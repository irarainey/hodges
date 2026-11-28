import type {
  ApiClient,
  CachedFileReport,
  FileReport,
  ReviewLength,
  ReviewOptions,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import {
  excludedFileCategory,
  type FileReviewProfile,
  fileReviewProfile,
  riskLevelsAscending,
} from "@workspace/core/risk";
import { computed, shallowReactive } from "vue";
import { queueSummary } from "../api/summary-queue";

type State =
  | { kind: "queued" | "running" | "unavailable" }
  | { kind: "error"; message: string };

export interface FileActivity {
  phase: "queued" | "running";
  label: string;
}

export function adjacentFileReviews(
  rows: readonly { file: FileSummary; report?: FileReport }[],
  selected: string,
) {
  const index = rows.findIndex(({ file }) => file.path === selected);
  function neighbour(step: -1 | 1) {
    if (index < 0) return;
    for (let i = index + step; i >= 0 && i < rows.length; i += step) {
      const { file, report } = rows[i];
      if (report && !excludedFileCategory(file.path))
        return { path: file.path, index: i };
    }
  }
  return { previous: neighbour(-1), next: neighbour(1) };
}

export function groupChangedFiles(files: readonly FileSummary[]) {
  const groups: Record<
    FileReviewProfile | NonNullable<ReturnType<typeof excludedFileCategory>>,
    { label: string; files: FileSummary[] }
  > = {
    code: { label: "Code", files: [] },
    configuration: { label: "Configuration", files: [] },
    document: { label: "Documentation", files: [] },
    image: { label: "Images", files: [] },
    data: { label: "Data", files: [] },
    pdf: { label: "PDFs", files: [] },
  };
  for (const file of files)
    groups[
      excludedFileCategory(file.path) ?? fileReviewProfile(file.path)
    ].files.push(file);
  return Object.values(groups).filter((group) => group.files.length > 0);
}

// Manual file reviews and the diff viewer share one preview per path.
export function createFileReviews(
  api: Pick<ApiClient, "getFileChange" | "summarisePull">,
  repository: string,
  number: number,
  reports: CachedFileReport[],
  onReport: (report: FileReport) => void,
  model?: string,
  length?: ReviewLength,
  options?: () => ReviewOptions,
) {
  const states = shallowReactive(new Map<string, State>());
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
  const discussedChats = shallowReactive(new Set<string>());
  function discussionId(path: string) {
    const file = completed.get(path);
    const id = file?.report.chatId;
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
  function rankFiles(
    files: readonly FileSummary[],
    selected?: string,
    previous?: readonly { file: FileSummary }[],
  ) {
    const ranked = files
      .map((file) => {
        const report = completed.get(file.path)?.report;
        const rank =
          report && report.level !== "unrated"
            ? riskLevelsAscending.indexOf(report.level)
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
  const previews = new Map<string, FileChange>();
  const reading = new Map<string, Promise<FileChange>>();
  let reads = Promise.resolve();
  const jobs = new Map<
    string,
    { controller: AbortController; done: Promise<void> }
  >();

  function preview(path: string): Promise<FileChange> {
    const cached = previews.get(path);
    if (cached) return Promise.resolve(cached);
    const pending = reading.get(path);
    if (pending) return pending;
    const request = reads
      .then(async () => {
        lifetime.signal.throwIfAborted();
        const result = await api.getFileChange(
          repository,
          number,
          path,
          lifetime.signal,
        );
        lifetime.signal.throwIfAborted();
        // Keep recent previews handy without retaining every patch of a large PR.
        const oldest = previews.keys().next().value;
        if (previews.size >= 8 && oldest !== undefined) previews.delete(oldest);
        previews.set(path, result);
        return result;
      })
      .finally(() => reading.delete(path));
    reading.set(path, request);
    reads = request.then(
      () => {},
      () => {},
    );
    return request;
  }

  function cancel(path: string) {
    jobs.get(path)?.controller.abort();
    jobs.delete(path);
    states.delete(path);
  }

  function review(path: string, displayed?: FileChange) {
    const existing = jobs.get(path);
    if (existing) return existing.done;
    if (lifetime.signal.aborted || excludedFileCategory(path))
      return Promise.resolve();
    const job = new AbortController();
    const done = run(path, job, displayed).finally(() => {
      if (jobs.get(path)?.controller === job) jobs.delete(path);
    });
    jobs.set(path, { controller: job, done });
    return done;
  }

  async function run(
    path: string,
    job: AbortController,
    displayed?: FileChange,
  ) {
    states.set(path, { kind: "queued" });
    try {
      const change = displayed ?? (await preview(path));
      job.signal.throwIfAborted();
      if (change.kind === "unavailable") {
        markPrevious(path);
        states.set(path, { kind: "unavailable" });
        return;
      }
      const { fingerprint } = change;
      const report = await queueSummary(job.signal, () => {
        states.set(path, { kind: "running" });
        return api.summarisePull(
          repository,
          number,
          job.signal,
          {
            path,
            fingerprint,
          },
          model,
          length,
          options?.(),
        );
      });
      job.signal.throwIfAborted();
      if (!report.findings) throw new Error("Expected a file review.");
      completed.set(path, { path, report, fingerprint });
      states.delete(path);
      onReport(report);
    } catch (error) {
      if (!job.signal.aborted) {
        previews.delete(path);
        states.set(path, {
          kind: "error",
          message:
            error instanceof Error
              ? error.message
              : "Could not review this file.",
        });
      }
    }
  }

  function dispose() {
    lifetime.abort();
    for (const job of jobs.values()) job.controller.abort();
  }
  return {
    states,
    activity,
    completed,
    discussionId,
    noteDiscussion: (id: string) => {
      discussedChats.add(id);
    },
    rankFiles,
    preview,
    review,
    cancel,
    markPrevious,
    reset() {
      for (const path of jobs.keys()) cancel(path);
      completed.clear();
      states.clear();
    },
    dispose,
  };
}
