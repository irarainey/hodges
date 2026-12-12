import {
  PullDetailError,
  RepositoryAccessError,
  RepositoryError,
  StaleFileDiffError,
} from "../repository/errors";
import { ReviewError, ReviewFormatError } from "../review/reports/errors";

const reasons = [
  "tls",
  "authentication",
  "network",
  "unexpected-pr-details",
  "repository-access",
  "stale-diff",
  "repository",
  "invalid-json",
  "timeout",
  "aborted",
  "type-error",
  "range-error",
  "unexpected",
  "authorization",
  "policy",
  "quota",
  "rate_limit",
  "capacity",
  "context_limit",
  "review-format",
  "review",
  "storage-permission",
  "storage-full",
  "missing-file",
] as const;
export type FailureReason = (typeof reasons)[number];
export function isFailureReason(value: unknown): value is FailureReason {
  return reasons.some((reason) => value === reason);
}

// Inspect causes locally, never serialize a message, stack, SDK payload or name.
export function failureReason(cause: unknown, depth = 0): FailureReason {
  if (cause instanceof PullDetailError) return "unexpected-pr-details";
  if (cause instanceof StaleFileDiffError) return "stale-diff";
  if (cause instanceof RepositoryAccessError) return "repository-access";
  if (cause instanceof Error) {
    if (cause.cause !== undefined && depth < 3) {
      const nested = failureReason(cause.cause, depth + 1);
      if (nested !== "unexpected") return nested;
    }
    if (cause.name === "TimeoutError") return "timeout";
    if (cause.name === "AbortError") return "aborted";
    if (cause instanceof ReviewFormatError) return "review-format";
    if (cause instanceof ReviewError) return "review";
    if ("code" in cause && cause.code === "ENOENT") return "missing-file";
    if (
      ("code" in cause && cause.code === "ENOSPC") ||
      cause.name === "QuotaExceededError"
    )
      return "storage-full";
    if (
      ("code" in cause &&
        (cause.code === "EACCES" || cause.code === "EPERM")) ||
      cause.name === "SecurityError"
    )
      return "storage-permission";
    if (/trust store|certificate|\bTLS\b/i.test(cause.message)) return "tls";
    if (/not authenticated|unauthorized/i.test(cause.message))
      return "authentication";
    if (/ECONNREFUSED|ENOTFOUND|fetch failed/i.test(cause.message))
      return "network";
    if (cause instanceof RepositoryError) return "repository";
    if (cause instanceof SyntaxError) return "invalid-json";
    if (cause instanceof RangeError) return "range-error";
    if (cause instanceof TypeError) return "type-error";
  }
  const data =
    cause && typeof cause === "object" && "data" in cause ? cause.data : cause;
  if (data && typeof data === "object" && "errorType" in data) {
    for (const kind of [
      "authentication",
      "authorization",
      "policy",
      "quota",
      "rate_limit",
      "capacity",
      "context_limit",
    ] as const)
      if (data.errorType === kind) return kind;
  }
  return "unexpected";
}
