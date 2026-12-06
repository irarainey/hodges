import {
  isRetryDelay,
  PullDetailError,
  RepositoryAccessError,
  RepositoryRateLimitError,
  StaleFileDiffError,
} from "@workspace/core/repositories";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export function httpFailure(status: number, detail: unknown) {
  if (
    detail &&
    typeof detail === "object" &&
    "error" in detail &&
    typeof detail.error === "string"
  ) {
    if (status === 412) return new StaleFileDiffError(detail.error);
    if (
      status === 429 &&
      "retryAfterMs" in detail &&
      isRetryDelay(detail.retryAfterMs)
    )
      return new RepositoryRateLimitError(detail.error, detail.retryAfterMs);
    if ("reconnect" in detail && detail.reconnect === true)
      return new RepositoryAccessError(detail.error, status);
    if ("code" in detail && detail.code === PullDetailError.code) {
      const cause = new PullDetailError();
      return new HttpError(status, cause.message, { cause });
    }
    return new HttpError(status, detail.error);
  }
  return new HttpError(status, `Request failed (HTTP ${status}).`);
}
