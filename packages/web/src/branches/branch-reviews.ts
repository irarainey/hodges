import type {
  ApiClient,
  BranchComparison,
  BranchReview,
  CachedFileReport,
  ReviewProgress,
} from "@workspace/core/contracts";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { excludedFileCategory } from "@workspace/core/risk";
import { shallowReactive } from "vue";
import { queueSummary } from "../api/summary-queue";
import type { usePreferences } from "../preferences/preferences";
import { reviewProgressPatch } from "../review/overview/progress-state";
import type { PullReviewState } from "../review/overview/pull-reviews";

type FileActivity = { path: string; running?: boolean; error?: string };
interface State {
  revision: string;
  list: { target: string; files: string; commits: string };
  newHead: boolean;
  review?: BranchReview;
  completed: Map<string, CachedFileReport>;
  events: Map<string, ReviewProgress>;
  progress?: PullReviewState;
  job?: { request: AbortController; automatic: boolean };
  file?: FileActivity;
  error?: string;
  notice?: string;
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
) {
  const states = shallowReactive(new Map<string, State>());
  function end(state: State, request: AbortController) {
    if (state.job?.request !== request) return;
    state.job = undefined;
    state.progress = undefined;
    for (const [path, event] of state.events)
      if (event.kind === "file-start") state.events.delete(path);
  }
  function cancel(state: State, notify = true) {
    if (!state.job) return;
    const { request } = state.job;
    request.abort();
    end(state, request);
    state.file = undefined;
    if (notify) state.notice = "Branch review cancelled.";
  }
  function forget(name: string) {
    const state = states.get(name);
    if (state) cancel(state, false);
    states.delete(name);
  }
  function open(data: BranchComparison, changedHead: boolean) {
    const saved = states.get(data.branch);
    if (saved?.revision === data.revision && saved.job) return saved;
    const newHead = changedHead || !!saved?.newHead;
    forget(data.branch);
    const files = data.cached?.files ?? [];
    const completed = shallowReactive(
      new Map(files.map((file) => [file.path, file])),
    );
    const events = shallowReactive(new Map<string, ReviewProgress>());
    if (saved?.revision === data.revision) {
      for (const [path, event] of saved.events)
        if (event.kind === "file-error" && !completed.has(path))
          events.set(path, event);
    }
    for (const path of data.cached?.overview?.failedFilePaths ?? []) {
      if (!completed.has(path) && !events.has(path))
        events.set(path, {
          kind: "file-error",
          revision: data.revision,
          path,
          message: "The file review failed. Review this file again to retry.",
        });
    }
    const state = shallowReactive<State>({
      revision: data.revision,
      list: {
        target: data.defaultBranch,
        files: countLabel(data.files, "file"),
        commits: countLabel(data.commits, "commit"),
      },
      newHead,
      completed,
      events,
      review: data.cached?.overview && {
        revision: data.revision,
        overview: data.cached.overview,
        files,
      },
    });
    states.set(data.branch, state);
    return state;
  }
  function failed(
    state: State,
    data: BranchComparison,
    cause: unknown,
    path?: string,
  ) {
    const message =
      cause instanceof Error
        ? cause.message
        : "Could not complete the branch review.";
    if (cause instanceof StaleFileDiffError) {
      forget(data.branch);
      stale(data, message);
    } else if (path !== undefined) {
      state.file = { path, error: message };
      state.events.set(path, {
        kind: "file-error",
        revision: data.revision,
        path,
        message,
      });
    } else state.error = message;
  }
  function begin(state: State, automatic: boolean) {
    const request = new AbortController();
    state.job = { request, automatic };
    state.error = undefined;
    state.notice = undefined;
    state.file = undefined;
    return request;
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
      state.revision !== data.revision ||
      !data.files.items.length ||
      (overviewOnly && !state.completed.size)
    )
      return;
    const request = begin(state, automatic);
    const model = preferences.reviewModel,
      length = preferences.reviewLength;
    if (!overviewOnly) {
      state.events.clear();
      state.completed.clear();
      state.review = undefined;
    }
    state.progress = { phase: "queued", overviewOnly };
    try {
      const result = await queueSummary(
        automatic ? "queueAutomaticBranch" : "queueManualBranch",
        { repository, signal: request.signal },
        () => {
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
              if (request.signal.aborted || event.revision !== data.revision)
                return;
              state.progress = {
                ...state.progress,
                ...reviewProgressPatch(state.progress, event),
              };
              if (event.kind === "file-done") {
                state.completed.set(event.file.path, event.file);
                state.events.set(event.file.path, event);
              } else if ("path" in event) state.events.set(event.path, event);
            },
          );
        },
      );
      if (request.signal.aborted) return;
      if (result.revision !== data.revision)
        throw new StaleFileDiffError(
          "The branch comparison changed. Refresh and try again.",
        );
      const listed = new Map(data.files.items.map((file) => [file.path, file]));
      for (const { path, report } of result.files) {
        const fingerprint = listed.get(path)?.fingerprint;
        if (fingerprint) {
          const previous = state.completed.get(path);
          state.completed.set(path, {
            path,
            fingerprint,
            report,
            ...(previous?.discussed &&
              report.chatId &&
              previous.report.chatId === report.chatId && { discussed: true }),
          });
        }
      }
      state.review = result;
      state.newHead = false;
    } catch (cause) {
      if (!request.signal.aborted) failed(state, data, cause);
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
      state.revision !== data.revision ||
      !file?.patch ||
      file.partial ||
      excludedFileCategory(path)
    )
      return;
    const request = begin(state, false);
    const model = preferences.reviewModel,
      length = preferences.reviewLength;
    state.file = { path, running: true };
    try {
      const result = await queueSummary(
        "queueBranchFile",
        { repository, signal: request.signal },
        () => {
          state.events.delete(path);
          state.completed.delete(path);
          state.review = undefined;
          return api.reviewBranchFile(
            repository,
            data.branch,
            data.revision,
            path,
            request.signal,
            model,
            length,
          );
        },
      );
      if (request.signal.aborted) return;
      if (result.path !== path || result.fingerprint !== file.fingerprint)
        throw new StaleFileDiffError(
          "The file diff changed. Refresh the comparison before reviewing it.",
        );
      state.completed.set(path, result);
      state.events.delete(path);
      state.file = undefined;
    } catch (cause) {
      if (!request.signal.aborted) failed(state, data, cause, path);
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
