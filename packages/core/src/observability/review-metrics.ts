import { AsyncLocalStorage } from "node:async_hooks";
import type { FileReport } from "../contracts/reports";
import type { ModelRetryBudget } from "../review/models/retries";
import { findingKindLabels } from "../review/reports/file-findings";
import {
  type Activity,
  type activityLog,
  failureOutcome,
  type Outcome,
} from "./activity-log";
import type { DiagnosticMetrics, MetricName } from "./diagnostic-details";
import { isOverviewWrite } from "./diagnostic-record";
import {
  hostFinish,
  recordUsedModel,
  withHostDiagnostics,
} from "./host-diagnostics";

const active = new AsyncLocalStorage<{
  start: number;
  counts: Record<string, number>;
  reviewRun?: number;
  detailed: boolean;
  assessments: Map<ModelRetryBudget, number>;
}>();
const fileOrdinal = new AsyncLocalStorage<number>();

export function withReviewFile<T>(ordinal: number, run: () => T) {
  return fileOrdinal.run(ordinal, run);
}

export function assessmentContext(budget: ModelRetryBudget) {
  const data = active.getStore();
  if (!data) return;
  let assessment = data.assessments.get(budget);
  if (assessment === undefined) {
    assessment = data.assessments.size + 1;
    data.assessments.set(budget, assessment);
  }
  const file = fileOrdinal.getStore();
  return {
    ...(data.reviewRun !== undefined && { reviewRun: data.reviewRun }),
    assessment,
    ...(file !== undefined && { fileOrdinal: file }),
  };
}

export function recordReviewMetric(name: MetricName, value = 1) {
  const data = active.getStore();
  if (data) data.counts[name] = (data.counts[name] ?? 0) + value;
}

export function collectingReviewMetrics() {
  return active.getStore()?.detailed === true;
}

export async function timeOverviewPhase<T>(
  name: "overviewGroupMs" | "overviewWriteMs",
  run: () => Promise<T>,
) {
  const start = performance.now();
  try {
    return await run();
  } finally {
    recordReviewMetric(name, performance.now() - start);
  }
}

export function recordFileCacheMiss(
  candidateFound: boolean,
  resetForFresh = false,
) {
  recordReviewMetric(
    candidateFound
      ? "fileCacheMismatch"
      : resetForFresh
        ? "fileCacheBypassed"
        : "fileCacheNotFound",
  );
}

// Runtime event callbacks can run outside the assessment's async context.
export function modelUsageRecorder(task: Activity | undefined) {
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
    if (isOverviewWrite(task)) {
      add("overviewWriteInputTokens", usage.inputTokens);
      add("overviewWriteOutputTokens", usage.outputTokens);
      add("overviewWriteCacheReadTokens", usage.cacheReadTokens);
    }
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
  return withHostDiagnostics(() => {
    const operation = log?.("reviewExecution");
    const finish = operation && hostFinish(operation);
    return active.run(
      {
        start,
        counts,
        reviewRun: operation?.operation,
        detailed: !!report || !!log?.enabled(),
        assessments: new Map(),
      },
      async () => {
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
      },
    );
  });
}
