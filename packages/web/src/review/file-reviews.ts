import type {
  ApiClient,
  CachedFileReport,
  FileFinding,
  FileReport,
  ReviewLength,
  ReviewOptions,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import { StaleFileDiffError } from "@workspace/core/repositories";
import {
  excludedFileCategory,
  type FileReviewProfile,
  fileReviewProfile,
  highestReviewLevel,
  riskLevelsAscending,
} from "@workspace/core/risk";
import { computed, type MaybeRefOrGetter, shallowReactive, toValue } from "vue";
import { queueSummary } from "../api/summary-queue";
import { createFilePreviews } from "./file-previews";

type State =
  | { kind: "queued" | "running"; chunk?: { completed: number; total: number } }
  | { kind: "unavailable"; reason?: string }
  | { kind: "error" | "stale"; message: string };

export interface FileActivity {
  phase: "queued" | "running";
  label: string;
}

type ReviewRow = { file: FileSummary; report?: FileReport };
export type RankedGroup = { label: string; ranked: ReviewRow[] };

export function summariseFileReviews(
  files: readonly FileSummary[],
  completed?: ReadonlyMap<string, CachedFileReport>,
) {
  const risk = { dangerous: 0, risky: 0, medium: 0, low: 0, ok: 0, unrated: 0 };
  const byKind = new Map<FileFinding["kind"], number>();
  let eligible = 0,
    reviewed = 0,
    notes = 0;
  for (const { path } of files) {
    if (excludedFileCategory(path)) continue;
    eligible++;
    const report = completed?.get(path)?.report;
    if (!report || report.previous) continue;
    reviewed++;
    risk[report.level]++;
    for (const { kind } of report.findings) {
      byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
      notes++;
    }
  }
  const highest = highestReviewLevel(
    [...riskLevelsAscending, "unrated" as const].filter(
      (level) => risk[level] > 0,
    ),
  );
  return { eligible, reviewed, risk, highest, notes, byKind };
}

export function nearbyPreviews(rows: readonly ReviewRow[], selected?: string) {
  if (selected) {
    const { next, previous } = adjacentFileReviews(rows, selected);
    const further =
      (next && adjacentFileReviews(rows, next.path).next) ??
      (previous && adjacentFileReviews(rows, previous.path).previous);
    return [next, previous, further].flatMap((row) => (row ? [row.path] : []));
  }
  const eligible = rows.filter(({ file }) => !excludedFileCategory(file.path));
  return [
    ...eligible.filter(({ report }) => report),
    ...eligible.filter(({ report }) => !report),
  ]
    .slice(0, 3)
    .map(({ file }) => file.path);
}

export function adjacentFileReviews(
  rows: readonly ReviewRow[],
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
  model?: MaybeRefOrGetter<string | undefined>,
  length?: ReviewLength,
  options?: () => ReviewOptions,
  revision?: string,
  autoReviewChanged?: (path: string) => boolean,
  onManualRestart?: () => void,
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
    if (!file || file.report.previous) return;
    const id = file.report.chatId;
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
  const { preview, preload, forget } = createFilePreviews(
    (path, signal) => api.getFileChange(repository, number, path, signal),
    lifetime.signal,
    revision,
  );
  const jobs = new Map<
    string,
    { controller: AbortController; done: Promise<void> }
  >();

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
    if (
      !automatic &&
      (completed.has(path) || states.get(path)?.kind === "error")
    )
      onManualRestart?.();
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
    const requestedModel = toValue(model);
    states.set(path, { kind: "queued" });
    try {
      const change = displayed ?? (await preview(path));
      job.signal.throwIfAborted();
      if (change.kind === "unavailable") {
        markPrevious(path);
        states.set(path, { kind: "unavailable", reason: change.reason });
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
      if (!report.findings) throw new Error("Expected a file review.");
      const displayedReport =
        requestedModel === toValue(model)
          ? report
          : { ...report, previous: true as const };
      completed.set(path, { path, report: displayedReport, fingerprint });
      states.delete(path);
      onReport(displayedReport);
    } catch (error) {
      if (!job.signal.aborted) {
        forget(path);
        const state = states.get(path);
        if (
          error instanceof StaleFileDiffError ||
          (state?.kind === "running" && state.chunk)
        )
          markPrevious(path);
        states.set(path, {
          kind: error instanceof StaleFileDiffError ? "stale" : "error",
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
    pullNumber: number,
    states,
    activity,
    completed,
    discussionId,
    noteDiscussion: (id: string) => {
      discussedChats.add(id);
    },
    rankFiles,
    preview,
    displayed(change: FileChange) {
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
      states.clear();
    },
    dispose,
  };
}
