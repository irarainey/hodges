import { AsyncLocalStorage } from "node:async_hooks";
import { type activityLog, failureOutcome, type Outcome } from "./activity-log";
import type { DiagnosticMetrics, MetricName } from "./diagnostic-details";

const active = new AsyncLocalStorage<{
  start: number;
  counts: Record<string, number>;
}>();

export function recordReviewMetric(name: MetricName, value = 1) {
  const data = active.getStore();
  if (data) data.counts[name] = (data.counts[name] ?? 0) + value;
}

export function firstFileReady() {
  const data = active.getStore();
  if (data && data.counts.firstFileMs === undefined)
    data.counts.firstFileMs = Math.round(performance.now() - data.start);
}

export function recordReviewFileList(
  listed: number,
  excluded: number,
  truncated: boolean,
) {
  const data = active.getStore();
  if (data)
    Object.assign(data.counts, {
      filesListed: listed,
      filesExcluded: excluded,
      fileListTruncated: Number(truncated),
      filesReviewed: 0,
      filesUnavailable: 0,
      filesFailed: 0,
      fileCacheHits: 0,
    } satisfies DiagnosticMetrics);
}

export function measureReview<T>(
  run: () => Promise<T>,
  report?: (counts: Readonly<Record<string, number>>) => void,
  log?: ReturnType<typeof activityLog>,
  signal?: AbortSignal,
) {
  const counts: Record<string, number> = {};
  const start = performance.now();
  const finish = log?.("reviewExecution");
  return active.run({ start, counts }, async () => {
    let outcome: Outcome = "completed";
    try {
      const result = await run();
      counts.completed = 1;
      return result;
    } catch (error) {
      outcome = failureOutcome(error, signal);
      throw error;
    } finally {
      counts.totalMs = Math.round(performance.now() - start);
      finish?.(outcome, undefined, undefined, { metrics: counts });
      report?.(counts);
    }
  });
}
