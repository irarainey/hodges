const metricNames = [
  "totalMs",
  "firstFileMs",
  "modelCount",
  "concurrencyLimit",
  "filesListed",
  "filesExcluded",
  "filesReviewed",
  "filesUnavailable",
  "filesFailed",
  "commitsListed",
  "commitListTruncated",
  "findings",
  "risk_failure",
  "risk_incorrect",
  "risk_loss",
  "risk_access",
  "risk_compatibility",
  "risk_resources",
  "risk_guidance",
  "fileListTruncated",
  "sourceReads",
  "snapshotHits",
  "fileCacheHits",
  "fileCacheBypassed",
  "fileCacheNotFound",
  "fileCacheMismatch",
  "fileCacheEvidenceChanged",
  "fileCacheCheckRequired",
  "fileCacheOtherProfile",
  "fileCacheNoHistory",
  "fileCacheNotChecked",
  "fileAssessments",
  "fileFirstPassAttempts",
  "fileFirstPassAccepted",
  "finalAssessments",
  "overviewGroupMs",
  "overviewWriteMs",
  "overviewWriteInstructionBytes",
  "overviewWriteEvidenceBytes",
  "overviewWriteGroupedBytes",
  "overviewWriteChangeBytes",
  "overviewWriteSourceBytes",
  "overviewWriteMetadataBytes",
  "overviewChangeCount",
  "overviewWriteOtherBytes",
  "overviewWriteInputTokens",
  "overviewWriteOutputTokens",
  "overviewWriteCacheReadTokens",
  "runtimeStarts",
  "runtimeStartMs",
  "runtimeStopMs",
  "sdkSessions",
  "sessionCreateMs",
  "sdkSends",
  "agentTurns",
  "modelDispatches",
  "providerDurationMs",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "overviewSchemaSends",
  "overviewTextSends",
  "overviewSchemaFallbacks",
  "overviewSchemaInvalid",
  "overviewTextInvalid",
  "formatRetries",
  "singleModelRetries",
  "rubberduckRetries",
  "rubberduckPartialPanels",
  "rubberduckReconciliationFallbacks",
] as const;
export type MetricName = (typeof metricNames)[number];
export type DiagnosticMetrics = Partial<Record<MetricName, number>>;

export function diagnosticMetrics(counts: Readonly<Record<string, number>>) {
  const metrics: DiagnosticMetrics = {};
  for (const key of metricNames) {
    const value = counts[key];
    if (Number.isFinite(value) && value >= 0)
      metrics[key] = Math.min(2_147_483_647, Math.round(value));
  }
  return metrics;
}

const exitReasons = [
  "clean-exit",
  "abnormal-exit",
  "killed",
  "crashed",
  "oom",
  "launch-failed",
  "integrity-failure",
  "memory-eviction",
] as const;
export function rendererExitReason(reason?: string) {
  return exitReasons.find((allowed) => allowed === reason);
}
