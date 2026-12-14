import {
  isProviderServerStatus,
  isRetryDelay,
  RepositoryAccessError,
  RepositoryError,
  RepositoryRateLimitError,
  ReviewSupersededError,
} from "@workspace/core/repositories";

export function providerFailure(
  detail: { error: unknown },
  hostStatus?: number,
) {
  if (typeof detail.error !== "string") return;
  if ("code" in detail && detail.code === ReviewSupersededError.code)
    return new ReviewSupersededError(detail.error);
  const upstream =
    "providerStatus" in detail ? detail.providerStatus : undefined;
  if (
    (hostStatus === undefined || hostStatus === 429) &&
    "retryAfterMs" in detail &&
    isRetryDelay(detail.retryAfterMs)
  )
    return new RepositoryRateLimitError(
      detail.error,
      detail.retryAfterMs,
      upstream === 403 ? 403 : 429,
    );
  if ("reconnect" in detail && detail.reconnect === true)
    return new RepositoryAccessError(
      detail.error,
      upstream === 401 || upstream === 403 ? upstream : hostStatus,
    );
  if (isProviderServerStatus(upstream))
    return new RepositoryError(detail.error, upstream);
}
