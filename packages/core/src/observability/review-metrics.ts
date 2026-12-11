import { AsyncLocalStorage } from "node:async_hooks";
import type { FileReport } from "../contracts/reports";
import { findingKindLabels } from "../review/reports/file-findings";
import { type activityLog, failureOutcome, type Outcome } from "./activity-log";
import type { DiagnosticMetrics, MetricName } from "./diagnostic-details";
import {
  hostFinish,
  recordUsedModel,
  withHostDiagnostics,
} from "./host-diagnostics";

const active = new AsyncLocalStorage<{
  start: number;
  counts: Record<string, number>;
}>();

export function recordReviewMetric(name: MetricName, value = 1) {
  const data = active.getStore();
  if (data) data.counts[name] = (data.counts[name] ?? 0) + value;
}

// Runtime event callbacks can run outside the assessment's async context.
export function modelUsageRecorder() {
  const counts = active.getStore()?.counts;
  if (!counts) return;
  const add = (name: MetricName, value: number | undefined) => {
    if (typeof value === "number" && Number.isFinite(value) && value >= 0)
      counts[name] = (counts[name] ?? 0) + value;
  };
  return (usage: {
    duration?: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
  }) => {
    add("providerDurationMs", usage.duration);
    add("inputTokens", usage.inputTokens);
    add("outputTokens", usage.outputTokens);
    add("cacheReadTokens", usage.cacheReadTokens);
  };
}

export function firstFileReady() {
  const data = active.getStore();
  if (data && data.counts.firstFileMs === undefined)
    data.counts.firstFileMs = Math.round(performance.now() - data.start);
}

export function recordReviewedFile(report: FileReport) {
  recordReviewMetric("filesReviewed");
  recordReviewMetric("findings", report.findings.length);
  for (const { kind } of report.findings)
    if (Object.hasOwn(findingKindLabels, kind))
      recordReviewMetric(`risk_${kind}`);
  for (const model of report.usedModels ?? []) recordUsedModel(model);
  recordUsedModel(report.model);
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
      findings: 0,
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
  return withHostDiagnostics(() =>
    active.run({ start, counts }, async () => {
      const finish = log && hostFinish(log("reviewExecution"));
      let outcome: Outcome = "completed";
      let cause: unknown;
      try {
        const result = await run();
        counts.completed = 1;
        return result;
      } catch (error) {
        cause = error;
        outcome = failureOutcome(error, signal);
        throw error;
      } finally {
        counts.totalMs = Math.round(performance.now() - start);
        finish?.(outcome, undefined, cause, { metrics: counts });
        report?.(counts);
      }
    }),
  );
}
