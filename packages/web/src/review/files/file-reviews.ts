import type {
  ApiClient,
  CachedFileReport,
  FileReport,
  ReviewedPullDetails,
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import {
  isGitObjectId,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import {
  excludedFileCategory,
  riskLevelsAscending,
} from "@workspace/core/risk";
import { computed, type MaybeRefOrGetter, shallowReactive, toValue } from "vue";
import { queueSummary } from "../../api/summary-queue";
import { FileReviewFailures } from "./file-failures";
import { createFilePreviews } from "./file-previews";

type State =
  | { kind: "queued" | "running"; chunk?: { completed: number; total: number } }
  | { kind: "unavailable"; reason?: string }
  | { kind: "error" | "stale"; message: string };

export interface FileActivity {
  phase: "queued" | "running";
  label: string;
}

// Manual file reviews and the diff viewer share one preview per path.
export function createFileReviews(
  api: Pick<ApiClient, "getFileChange" | "summarisePull">,
  repository: string,
  number: number,
  reports: CachedFileReport[],
  onReport: (report: FileReport, overviewCurrent: boolean) => void,
  model?: MaybeRefOrGetter<string | undefined>,
  length?: ReviewLength,
  options?: () => ReviewOptions,
  {
    revision,
    headCommit,
  }: Pick<ReviewedPullDetails, "revision" | "headCommit"> = {},
  autoReviewChanged?: (path: string) => boolean,
  sharedFailures?: FileReviewFailures,
) {
  const failures = sharedFailures ?? new FileReviewFailures();
  const states = shallowReactive(new Map<string, State>());
  function stateFor(path: string): State | undefined {
    const local = states.get(path);
    if (local) return local;
    const message = failures.get(path, revision);
    if (message !== undefined) return { kind: "error", message };
  }
  const jobs = shallowReactive(
    new Map<
      string,
      {
        controller: AbortController;
        done: Promise<void>;
        automatic: boolean;
      }
    >(),
  );
  const activity = computed<FileActivity | undefined>(() => {
    let remaining = 0;
    let running = false;
    for (const state of states.values()) {
      if (state.kind === "running") running = true;
      if (state.kind === "queued" || state.kind === "running") remaining++;
    }
    if (!remaining) return;
    return {
      phase: running ? "running" : "queued",
      label: `${remaining} ${remaining === 1 ? "file" : "files"} ${running ? "left" : "queued"}`,
    };
  });
  const completed = shallowReactive(new Map(reports.map((r) => [r.path, r])));
  const displayedPatches = shallowReactive(new Map<string, string>());
  function currentChatId(path: string) {
    const file = completed.get(path);
    if (!file?.report.chatId) return;
    // A settings change can retire a report from review reuse without changing
    // the evidence for its conversation. A matching path alone isn't enough.
    if (
      !file.report.previous ||
      (isGitObjectId(headCommit) &&
        file.report.reviewedHead?.toLowerCase() === headCommit.toLowerCase() &&
        displayedPatches.get(path) === file.fingerprint)
    )
      return file.report.chatId;
  }
  function visibleFile(path: string) {
    if (jobs.get(path)?.automatic === false) return;
    return completed.get(path);
  }
  const discussedChats = shallowReactive(new Set<string>());
  function discussionId(path: string) {
    const file = visibleFile(path);
    if (!file) return;
    const id = currentChatId(path);
    if (id && (file.discussed || discussedChats.has(id))) return id;
  }
  function markPrevious(path: string) {
    const cached = completed.get(path);
    if (cached && !cached.report.previous)
      completed.set(path, {
        ...cached,
        report: { ...cached.report, previous: true },
      });
  }
  function invalidateDiff(path: string) {
    displayedPatches.delete(path);
    markPrevious(path);
  }
  function rankFiles(
    files: readonly FileSummary[],
    selected?: string,
    previous?: readonly { file: FileSummary }[],
  ) {
    const ranked = files
      .map((file) => {
        const report = visibleFile(file.path)?.report;
        const level = completed.get(file.path)?.report.level;
        const rank =
          level && level !== "unrated"
            ? riskLevelsAscending.indexOf(level)
            : -1;
        return { file, report, rank };
      })
      .sort((a, b) => b.rank - a.rank);
    if (selected && previous) {
      const slot = previous.findIndex(({ file }) => file.path === selected);
      const index = ranked.findIndex(({ file }) => file.path === selected);
      if (slot >= 0 && index >= 0 && slot !== index)
        ranked.splice(slot, 0, ...ranked.splice(index, 1));
    }
    return ranked;
  }
  const lifetime = new AbortController();
  const { preview, preload, forget, clear } = createFilePreviews(
    (path, signal) => api.getFileChange(repository, number, path, signal),
    lifetime.signal,
    revision,
  );

  function cancel(path: string) {
    jobs.get(path)?.controller.abort();
    jobs.delete(path);
    states.delete(path);
  }

  function review(path: string, displayed?: FileChange, automatic = false) {
    const existing = jobs.get(path);
    if (existing) return existing.done;
    if (
      lifetime.signal.aborted ||
      excludedFileCategory(path) ||
      states.get(path)?.kind === "stale"
    )
      return Promise.resolve();
    const job = new AbortController();
    const done = run(path, job, automatic, displayed).finally(() => {
      if (jobs.get(path)?.controller === job) jobs.delete(path);
    });
    jobs.set(path, { controller: job, done, automatic });
    return done;
  }

  async function run(
    path: string,
    job: AbortController,
    automatic: boolean,
    displayed?: FileChange,
  ) {
    const requestedModel = toValue(model);
    states.set(path, { kind: "queued" });
    try {
      const change = displayed ?? (await preview(path));
      job.signal.throwIfAborted();
      if (change.kind === "unavailable") {
        failures.remove(path, revision);
        invalidateDiff(path);
        states.set(path, { kind: "unavailable", reason: change.reason });
        return;
      }
      const { fingerprint } = change;
      const saved = completed.get(path);
      if (saved && saved.fingerprint !== fingerprint) invalidateDiff(path);
      const action = automatic ? "queueAutomaticFile" : "queueManualFile";
      const queued = { repository, number, signal: job.signal };
      const result = await queueSummary(action, queued, () => {
        states.set(path, { kind: "running" });
        return api.summarisePull(
          repository,
          number,
          job.signal,
          {
            path,
            fingerprint,
          },
          requestedModel,
          length,
          options?.(),
          (event) => {
            if (
              !job.signal.aborted &&
              event.kind === "file-start" &&
              event.path === path &&
              event.chunk
            )
              states.set(path, { kind: "running", chunk: event.chunk });
          },
        );
      });
      job.signal.throwIfAborted();
      if (!result.findings) throw new Error("Expected a file review.");
      const { overviewCurrent, ...report } = result;
      const displayedReport =
        requestedModel === toValue(model)
          ? report
          : { ...report, previous: true as const };
      completed.set(path, { path, report: displayedReport, fingerprint });
      failures.remove(path, revision);
      states.delete(path);
      onReport(displayedReport, overviewCurrent === true);
    } catch (error) {
      if (!job.signal.aborted) {
        forget(path);
        if (error instanceof StaleFileDiffError) {
          invalidateDiff(path);
          failures.remove(path, revision);
          states.set(path, { kind: "stale", message: error.message });
        } else {
          failures.set(
            path,
            revision,
            error instanceof Error
              ? error.message
              : "Could not review this file.",
          );
          states.delete(path);
        }
      }
    }
  }

  function dispose() {
    lifetime.abort();
    for (const job of jobs.values()) job.controller.abort();
  }
  return {
    pullNumber: number,
    stateFor,
    activity,
    completed,
    restore(reports: readonly CachedFileReport[]) {
      clear();
      displayedPatches.clear();
      completed.clear();
      for (const file of reports) completed.set(file.path, file);
    },
    progressed(event: ReviewProgress) {
      if (event.revision !== revision) return;
      if (!sharedFailures) failures.progressed(event);
      if (event.kind === "file-done") {
        completed.set(event.file.path, event.file);
        states.delete(event.file.path);
      } else if (event.kind === "file-error") {
        if (!jobs.has(event.path)) states.delete(event.path);
      } else if (event.kind === "file-unavailable") {
        invalidateDiff(event.path);
        states.set(event.path, { kind: "unavailable", reason: event.reason });
      }
    },
    visibleFile,
    currentChatId,
    discussionId,
    noteDiscussion: (id: string) => {
      discussedChats.add(id);
    },
    rankFiles,
    preview,
    displayed(change: FileChange) {
      if (change.kind === "patch" && revision && change.revision === revision)
        displayedPatches.set(change.path, change.fingerprint);
      else displayedPatches.delete(change.path);
      if (change.kind === "unavailable")
        states.set(change.path, { kind: "unavailable", reason: change.reason });
      else if (states.get(change.path)?.kind === "unavailable")
        states.delete(change.path);
      const saved = completed.get(change.path);
      if (
        !saved ||
        (change.kind === "patch" && change.fingerprint === saved.fingerprint)
      )
        return;
      markPrevious(change.path);
      if (change.kind === "patch" && autoReviewChanged?.(change.path))
        void review(change.path, change, true);
    },
    preload,
    review,
    cancel,
    markPrevious,
    reset() {
      for (const path of jobs.keys()) cancel(path);
      completed.clear();
      displayedPatches.clear();
      states.clear();
      failures.clear();
    },
    dispose,
  };
}
