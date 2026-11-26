import {
  type ApiClient,
  type CachedFileReport,
  type PullReport,
  type ReviewLength,
  reviewConcurrency,
} from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { computed, shallowReactive } from "vue";
import { queueSummary } from "../api/summary-queue";

type State =
  | { kind: "queued" | "running" | "unavailable" }
  | { kind: "error"; message: string };

export type FileActivity = "queued" | "running";

// One instance per open PR. Both the background pass and the diff viewer share
// reads: Electron supports one preview at a time, independently of model calls.
export function createFileReviews(
  api: Pick<ApiClient, "getFileChange" | "summarisePull">,
  repository: string,
  number: number,
  reports: CachedFileReport[],
  onReport: (report: PullReport) => void,
  model?: string,
  length?: ReviewLength,
) {
  const states = shallowReactive(new Map<string, State>());
  const activity = computed(() => {
    let pending: FileActivity | undefined;
    for (const state of states.values()) {
      if (state.kind === "running") return "running";
      if (state.kind === "queued") pending = "queued";
    }
    return pending;
  });
  const completed = shallowReactive(new Map(reports.map((r) => [r.path, r])));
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

  function invalidate(path: string) {
    cancel(path);
    completed.delete(path);
  }

  function review(path: string, displayed?: FileChange) {
    const existing = jobs.get(path);
    if (existing) return existing.done;
    if (lifetime.signal.aborted) return Promise.resolve();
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
        completed.delete(path);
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
        );
      });
      job.signal.throwIfAborted();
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

  async function scan(
    paths: string[],
    signal: AbortSignal,
    selected: () => string | undefined,
  ) {
    const remaining = new Set(paths);
    async function worker() {
      while (remaining.size && !signal.aborted && !lifetime.signal.aborted) {
        const preferred = selected();
        const path =
          preferred && remaining.has(preferred)
            ? preferred
            : remaining.values().next().value;
        if (path === undefined) break;
        remaining.delete(path);
        const pending = jobs.get(path);
        if (pending) {
          await pending.done;
          continue;
        }
        if (completed.has(path) || states.get(path)?.kind === "unavailable")
          continue;
        const stop = () => cancel(path);
        signal.addEventListener("abort", stop, { once: true });
        try {
          await review(path);
        } finally {
          signal.removeEventListener("abort", stop);
        }
      }
    }
    await Promise.all(
      Array.from(
        { length: Math.min(reviewConcurrency, remaining.size) },
        worker,
      ),
    );
  }

  function dispose() {
    lifetime.abort();
    for (const job of jobs.values()) job.controller.abort();
  }
  return {
    states,
    activity,
    completed,
    preview,
    review,
    scan,
    cancel,
    invalidate,
    dispose,
  };
}
