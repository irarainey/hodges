import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { GitHubLoginError } from "../../auth/github-login";
import { RepositoryError } from "../../repository/errors";
import {
  ModelRetryDeferredError,
  ReviewModelsUnavailableError,
} from "../reports/errors";
import { maxReviewRetries, modelRetryDelay } from "./policy";
import { remainingModelTime } from "./request-deadline";

// Each reviewer and reconciliation stage owns a budget. A format correction
// inside its SDK session spends the same budget as starting a new session.
export class ModelRetryBudget {
  private static readonly active = new AsyncLocalStorage<ModelRetryBudget>();
  private retries = 0;

  static current() {
    return ModelRetryBudget.active.getStore() ?? new ModelRetryBudget();
  }
  get used() {
    return this.retries;
  }

  run<T>(task: () => Promise<T>) {
    return ModelRetryBudget.active.run(this, task);
  }
  takeRetry() {
    if (this.retries >= maxReviewRetries) return false;
    this.retries++;
    return true;
  }
}

export async function waitForModelRetry(
  round: number,
  signal: AbortSignal,
  error?: unknown,
) {
  signal.throwIfAborted();
  const normal = modelRetryDelay(round);
  const advised = providerDelay(error);
  const ms = Math.max(normal, advised ?? 0);
  // Node timers above int32 max fire almost immediately instead of waiting.
  // With no known request deadline, never extend the ordinary backoff.
  if (advised !== undefined) {
    const remaining = remainingModelTime(signal);
    if (
      ms > 2_147_483_647 ||
      (remaining === undefined ? ms > normal : ms >= remaining)
    )
      throw new ModelRetryDeferredError();
  }
  await delay(ms, undefined, { signal });
}

function providerDelay(error: unknown) {
  const data = errorData(error);
  if (!data || typeof data !== "object" || !("retryAfterSeconds" in data))
    return;
  const seconds = data.retryAfterSeconds;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0)
    return;
  const status = modelFailureStatus(error);
  if (
    status === 429 ||
    status === 503 ||
    ("errorType" in data &&
      (data.errorType === "rate_limit" || data.errorType === "capacity"))
  )
    return Math.ceil(seconds * 1000);
}

function errorData(error: unknown) {
  return error && typeof error === "object" && "data" in error
    ? error.data
    : error;
}

export function modelFailureStatus(error: unknown) {
  const data = errorData(error);
  if (!data || typeof data !== "object") return;
  const status =
    "statusCode" in data
      ? data.statusCode
      : "status" in data
        ? data.status
        : undefined;
  return typeof status === "number" &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
    ? status
    : undefined;
}

export function isReviewInterruption(error: unknown) {
  return (
    error instanceof RepositoryError ||
    error instanceof GitHubLoginError ||
    (error instanceof Error && error.name === "AbortError")
  );
}

export function reviewFailureKind(error: unknown) {
  if (
    error instanceof ModelRetryDeferredError ||
    error instanceof ReviewModelsUnavailableError
  )
    return "permanent";
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      /^Timeout after \d+ms\b/i.test(error.message))
  )
    return "timeout";
  // The SDK exposes provider failures as RPC errors with session.error data.
  const data = errorData(error);
  if (!data || typeof data !== "object") return "transient";
  if (
    "errorType" in data &&
    [
      "authentication",
      "authorization",
      "policy",
      "quota",
      "context_limit",
    ].some((kind) => kind === data.errorType)
  )
    return "permanent";
  const status = modelFailureStatus(error);
  if (
    status === 408 ||
    status === 504 ||
    ("code" in data && data.code === "ETIMEDOUT")
  )
    return "timeout";
  return typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    ![425, 429].includes(status)
    ? "permanent"
    : "transient";
}
