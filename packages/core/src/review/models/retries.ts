import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { GitHubLoginError } from "../../auth/github-login";
import { RepositoryError } from "../../repository/errors";
import { maxReviewRetries, modelRetryDelay } from "./policy";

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

export function waitForModelRetry(round: number, signal: AbortSignal) {
  return delay(modelRetryDelay(round), undefined, { signal });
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
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      /^Timeout after \d+ms\b/i.test(error.message))
  )
    return "timeout";
  // The SDK exposes provider failures as RPC errors with session.error data.
  const data =
    error && typeof error === "object" && "data" in error ? error.data : error;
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
  const status =
    "statusCode" in data
      ? data.statusCode
      : "status" in data
        ? data.status
        : undefined;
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
