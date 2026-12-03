import {
  PullDetailError,
  RepositoryAccessError,
  RepositoryError,
  StaleFileDiffError,
} from "../repository/errors";
import { ReviewError, ReviewFormatError } from "../review/reports/errors";

// Only these public runtime codes and class labels can reach a log. Arbitrary
// Error.name, .code, messages and stacks can all contain private data.
const runtimeCodes = [
  "EACCES",
  "EPERM",
  "ENOENT",
  "ENOSPC",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "CERT_HAS_EXPIRED",
] as const;

function exceptionType(error: Error) {
  if (error instanceof PullDetailError) return "PullDetailError";
  if (error instanceof RepositoryAccessError) return "RepositoryAccessError";
  if (error instanceof StaleFileDiffError) return "StaleFileDiffError";
  if (error instanceof RepositoryError) return "RepositoryError";
  if (error instanceof ReviewFormatError) return "ReviewFormatError";
  if (error instanceof ReviewError) return "ReviewError";
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof RangeError) return "RangeError";
  return "Error";
}

export function exceptionDetails(error: unknown): {
  exception?: ReturnType<typeof exceptionType>;
  causeCode?: (typeof runtimeCodes)[number];
} {
  if (!(error instanceof Error)) return {};
  const exception = exceptionType(error);
  let cause: unknown = error;
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    const code = "code" in cause ? cause.code : undefined;
    const causeCode = runtimeCodes.find((known) => known === code);
    if (causeCode) return { exception, causeCode };
    cause = cause.cause;
  }
  return { exception };
}
