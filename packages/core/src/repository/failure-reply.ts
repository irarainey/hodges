import type { RepositoryFailureReply } from "../contracts/api";
import {
  isProviderServerStatus,
  PullDetailError,
  RepositoryAccessError,
  type RepositoryError,
  ReviewSupersededError,
  StaleFileDiffError,
} from "./errors";
import { RepositoryRateLimitError } from "./rate-limit";

// Keep the upstream status separate from the host's HTTP status (in
// particular, a rejected repository token is not an expired Hodges session).
export function repositoryErrorReply(
  error: RepositoryError,
): RepositoryFailureReply {
  const body = { error: error.message };
  if (error instanceof RepositoryRateLimitError)
    return {
      ...body,
      providerStatus: error.providerStatus,
      retryAfterMs: error.retryAfterMs,
    };
  if (error instanceof RepositoryAccessError)
    return {
      ...body,
      reconnect: true,
      ...((error.status === 401 || error.status === 403) && {
        providerStatus: error.status,
      }),
    };
  if (isProviderServerStatus(error.status))
    return { ...body, providerStatus: error.status };
  if (error instanceof StaleFileDiffError)
    return { ...body, staleFileDiff: true };
  if (error instanceof PullDetailError)
    return { ...body, code: PullDetailError.code };
  if (error instanceof ReviewSupersededError)
    return { ...body, code: ReviewSupersededError.code };
  return body;
}
