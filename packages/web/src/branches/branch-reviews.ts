import type {
  ApiClient,
  BranchComparison,
  BranchReview,
  ReviewProgress,
} from "@workspace/core/contracts";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { excludedFileCategory } from "@workspace/core/risk";
import { shallowReactive } from "vue";
import { queueSummary } from "../api/summary-queue";
import type { usePreferences } from "../preferences/preferences";
import type { DisplayFileReview } from "../review/files/file-list";
import { reviewProgressPatch } from "../review/overview/progress-state";
import type { PullReviewState } from "../review/overview/pull-reviews";
import {
  canWriteBranchOverview,
  completedResult,
  restoreFailures,
  savedEvidence,
  updateFileFailures,
} from "./branch-review-evidence";

type FileActivity = {
  path: string;
  phase?: "queued" | "running";
  error?: string;
};
type Job = {
  request: AbortController;
  automatic: boolean;
  reconcile?: () => Promise<void>;
};
export interface BranchReviewState {
  revision: string;
  list: { target: string; files: string; commits: string };
  review?: BranchReview;
  completed: Map<string, DisplayFileReview>;
  events: Map<string, ReviewProgress>;
  progress?: PullReviewState;
  job?: Job;
  restoring?: AbortController;
  file?: FileActivity;
  error?: string;
  notice?: string;
  cancelled?: boolean;
}

function countLabel(
  list: { items: readonly unknown[]; truncated: boolean },
  unit: string,
) {
  const count = list.items.length;
  return `${count}${list.truncated ? "+" : ""} ${unit}${count === 1 && !list.truncated ? "" : "s"}`;
}

export function createBranchReviews(
  api: ApiClient,
  repository: string,
  preferences: ReturnType<typeof usePreferences>,
  stale: (comparison: BranchComparison, message: string) => void,
  reviewed: (comparison: BranchComparison) => void,
  readSaved: (branch: string, signal: AbortSignal) => Promise<BranchComparison>,
) {
  const states = shallowReactive(new Map<string, BranchReviewState>());
  function end(state: BranchReviewState, request: AbortController) {
    if (state.job?.request !== request) return;
    state.job = undefined;
    state.progress = undefined;
    for (const [path, event] of state.events)
      if (event.kind === "file-start") state.events.delete(path);
  }
  function cancel(state: BranchReviewState, notify = true) {
    if (!state.job) return;
    const { request, reconcile } = state.job;
    if (notify && state.progress) state.cancelled = true;
    request.abort();
    end(state, request);
    state.file = undefined;
    if (notify) {
      state.notice = "Branch review cancelled.";
      return reconcile?.();
    }
  }
  function forget(name: string) {
    const state = states.get(name);
    if (state) {
      cancel(state, false);
      state.restoring?.abort();
    }
    states.delete(name);
  }
  function open(data: BranchComparison) {
    const saved = states.get(data.branch);
    if (saved?.revision === data.revision && saved.job) return saved;
    forget(data.branch);
    const events = shallowReactive(
      new Map<string, ReviewProgress>(
        saved?.revision === data.revision ? saved.events : undefined,
      ),
    );
    restoreFailures(data, events);
    const state = shallowReactive<BranchReviewState>({
      revision: data.revision,
      list: {
        target: data.defaultBranch,
        files: countLabel(data.files, "file"),
        commits: countLabel(data.commits, "commit"),
      },
      events,
      ...savedEvidence(data),
    });
    states.set(data.branch, state);
    if (state.review) reviewed(data);
    return state;
  }
  async function reconcile(state: BranchReviewState, data: BranchComparison) {
    const request = new AbortController();
    state.restoring = request;
    try {
      const saved = await readSaved(data.branch, request.signal);
      if (request.signal.aborted) return;
      if (saved.revision !== data.revision)
        throw new StaleFileDiffError(
          "The branch comparison changed. Refresh and try again.",
        );
      Object.assign(state, savedEvidence(saved));
      restoreFailures(saved, state.events);
      if (state.review) reviewed(saved);
    } catch (cause) {
      if (!request.signal.aborted) {
        forget(data.branch);
        stale(
          data,
          cause instanceof Error
            ? cause.message
            : "Could not check the saved review. Refresh to try again.",
        );
      }
    } finally {
      if (state.restoring === request) state.restoring = undefined;
    }
  }
  async function interrupted(
    state: BranchReviewState,
    data: BranchComparison,
    job: Job,
    cause: unknown,
    path?: string,
  ) {
    if (job.request.signal.aborted) return;
    const message =
      cause instanceof Error
        ? cause.message
        : "Could not complete the branch review.";
    if (cause instanceof StaleFileDiffError) {
      forget(data.branch);
      stale(data, message);
      return;
    }
    if (path !== undefined) {
      state.file = { path, error: message };
      state.events.set(path, {
        kind: "file-error",
        revision: data.revision,
        path,
        message,
      });
    } else state.error = message;
    end(state, job.request);
    await job.reconcile?.();
  }
  function begin(state: BranchReviewState, automatic: boolean): Job {
    const job = { request: new AbortController(), automatic };
    state.job = job;
    state.error = undefined;
    state.notice = undefined;
    state.file = undefined;
    return job;
  }
  function admitted(
    state: BranchReviewState,
    data: BranchComparison,
    job: Job,
  ) {
    // Keep progress distinct from the last committed snapshot. If the reply is
    // interrupted, only the host knows whether it committed a replacement.
    const { completed, review } = state;
    job.reconcile = () => {
      state.completed = completed;
      state.review = review;
      return reconcile(state, data);
    };
  }
  async function review(
    data: BranchComparison,
    overviewOnly = false,
    automatic = false,
  ) {
    const state = states.get(data.branch);
    if (
      !state ||
      state.job ||
      state.restoring ||
      state.revision !== data.revision ||
      !data.files.items.length ||
      (overviewOnly && !canWriteBranchOverview(data, state.completed))
    )
      return;
    const job = begin(state, automatic);
    state.cancelled = false;
    const { request } = job;
    const committed = state.completed;
    const model = preferences.reviewModel,
      length = preferences.reviewLength;
    state.progress = { phase: "queued", overviewOnly };
    try {
      const result = await queueSummary(
        automatic ? "queueAutomaticBranch" : "queueManualBranch",
        { repository, signal: request.signal },
        (track) => {
          admitted(state, data, job);
          if (!overviewOnly) state.events.clear();
          state.progress = {
            phase: overviewOnly ? "running" : "files",
            overviewOnly,
          };
          return api.reviewBranch(
            repository,
            data.branch,
            data.revision,
            request.signal,
            model,
            length,
            overviewOnly ? { overviewOnly: true } : undefined,
            (event) => {
              if (
                request.signal.aborted ||
                state.job !== job ||
                event.revision !== data.revision
              )
                return;
              track(event);
              if (
                event.kind === "model-calls" ||
                (overviewOnly && event.kind !== "synthesis")
              )
                return;
              state.progress = {
                ...state.progress,
                ...reviewProgressPatch(state.progress, event),
              };
              if (event.kind === "file-done" || event.kind === "file-error") {
                if (state.completed === committed) {
                  state.completed = shallowReactive(new Map(committed));
                  state.review = undefined;
                }
              }
              if (event.kind === "file-done") {
                state.completed.set(event.file.path, event.file);
                state.events.set(event.file.path, event);
              } else if ("path" in event) {
                if (event.kind === "file-error") {
                  const saved = state.completed.get(event.path);
                  if (saved)
                    state.completed.set(event.path, {
                      ...saved,
                      retainedAfterFailure: true,
                    });
                }
                state.events.set(event.path, event);
              }
            },
          );
        },
      );
      if (request.signal.aborted) return;
      if (result.revision !== data.revision)
        throw new StaleFileDiffError(
          "The branch comparison changed. Refresh and try again.",
        );
      state.completed = completedResult(data, result, state.completed);
      updateFileFailures(result.revision, result, state.events);
      state.review = result;
      reviewed(data);
    } catch (cause) {
      await interrupted(state, data, job, cause);
    } finally {
      end(state, request);
    }
  }
  async function reviewFile(data: BranchComparison, path: string) {
    const state = states.get(data.branch);
    const file = data.files.items.find((file) => file.path === path);
    if (
      !state ||
      state.job ||
      state.restoring ||
      state.revision !== data.revision ||
      !file ||
      (!file.deferred && (!file.patch || file.partial || !file.fingerprint)) ||
      excludedFileCategory(path)
    )
      return;
    const job = begin(state, false);
    const { request } = job;
    const model = preferences.reviewModel,
      length = preferences.reviewLength;
    state.file = { path, phase: "queued" };
    try {
      const result = await queueSummary(
        "queueBranchFile",
        { repository, signal: request.signal },
        (track) => {
          admitted(state, data, job);
          state.file = { path, phase: "running" };
          state.events.delete(path);
          return api.reviewBranchFile(
            repository,
            data.branch,
            data.revision,
            path,
            request.signal,
            model,
            length,
            track,
          );
        },
      );
      if (request.signal.aborted) return;
      const fingerprint =
        file.fingerprint ?? state.completed.get(path)?.fingerprint;
      if (
        result.path !== path ||
        (fingerprint && result.fingerprint !== fingerprint) ||
        (result.report.reviewedHead && result.report.reviewedHead !== data.head)
      )
        throw new StaleFileDiffError(
          "The file diff changed. Refresh the comparison before reviewing it.",
        );
      state.completed.set(path, result);
      state.review = undefined;
      state.events.delete(path);
      state.file = undefined;
    } catch (cause) {
      await interrupted(state, data, job, cause, path);
    } finally {
      end(state, request);
    }
  }
  return {
    states,
    open,
    review,
    reviewFile,
    cancel,
    forget,
    clear: () => {
      for (const name of states.keys()) forget(name);
    },
  };
}
