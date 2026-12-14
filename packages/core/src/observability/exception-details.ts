import { branchErrors } from "../branches/errors";
import {
  PullDetailError,
  RepositoryAccessError,
  RepositoryError,
  ReviewSupersededError,
  StaleFileDiffError,
} from "../repository/errors";
import { RepositoryRateLimitError } from "../repository/rate-limit";
import {
  proseFields,
  ReviewError,
  ReviewFormatError,
  reviewFormatDescriptions,
  SummaryLengthError,
} from "../review/reports/errors";
import { isRiskArea, type RiskArea } from "../review/reports/risk";
import { exceptionLocation } from "./exception-location";
import { type FailureReason, failureReason } from "./failure";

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
  if (error instanceof RepositoryRateLimitError)
    return "RepositoryRateLimitError";
  if (error instanceof RepositoryAccessError) return "RepositoryAccessError";
  if (error instanceof StaleFileDiffError) return "StaleFileDiffError";
  if (error instanceof ReviewSupersededError) return "ReviewSupersededError";
  if (error instanceof RepositoryError) return "RepositoryError";
  if (error instanceof ReviewFormatError) return "ReviewFormatError";
  if (error instanceof ReviewError) return "ReviewError";
  if (error instanceof SyntaxError) return "SyntaxError";
  if (error instanceof TypeError) return "TypeError";
  if (error instanceof RangeError) return "RangeError";
  return "Error";
}

const descriptions = {
  authentication: "Authentication failed.",
  authorization: "Access was denied.",
  policy: "The provider rejected the request under its policy.",
  quota: "The provider quota was exceeded.",
  rate_limit: "The provider rate limit was exceeded.",
  capacity: "The model provider is at capacity.",
  context_limit: "The request exceeded the model context limit.",
  tls: "The secure connection could not be established.",
  network: "The network request failed.",
  timeout: "The operation timed out.",
  aborted: "The operation was cancelled.",
  "unexpected-pr-details":
    "The provider returned unexpected pull request details.",
  "invalid-json": "The response was not valid JSON.",
  "repository-access": "Repository access failed.",
  "repository-service": "The repository provider returned a server error.",
  "stale-diff": "The file diff is out of date.",
  "review-superseded":
    "The review inputs changed before the result could be published.",
  repository: "The repository request failed.",
  "storage-permission": "Storage access was denied.",
  "storage-full": "Storage is full.",
  "missing-file": "The requested file was not found.",
  "type-error": "An unexpected value type was used.",
  "range-error": "A value was outside its allowed range.",
  review: "The review failed.",
  "review-format": reviewFormatDescriptions.review,
  unexpected: "No recognised error description.",
} satisfies Record<FailureReason, string>;

// Return the matching application literal, never a provider's message or a
// model correction (which can interpolate input even on a ReviewFormatError).
const knownMessages = [
  ...Object.values(branchErrors),
  "The provider returned no text.",
  "The model returned an invalid conversation title.",
  "The model returned an invalid chat response.",
  "The review timed out. Try the review again.",
  "The title and description check is unavailable.",
  "The model provider asked Hodges to wait longer than this request allows. Try again later.",
  "None of the selected models returned a usable review. Retry or check the models in Preferences.",
];

export interface ExceptionDetails extends ReturnType<typeof exceptionLocation> {
  exception?: ReturnType<typeof exceptionType>;
  causeCode?: (typeof runtimeCodes)[number];
  description?: string;
  rule?: keyof typeof reviewFormatDescriptions;
  field?: (typeof proseFields)[number];
  scoreArea?: RiskArea;
  actualWords?: number;
  allowedWords?: number;
}

export function exceptionDetails(error: unknown): ExceptionDetails {
  const reason = failureReason(error);
  if (!(error instanceof Error)) return { description: descriptions[reason] };
  const exception = exceptionType(error);
  const rule =
    error instanceof ReviewFormatError &&
    Object.hasOwn(reviewFormatDescriptions, error.kind)
      ? error.kind
      : undefined;
  const field =
    error instanceof ReviewFormatError
      ? proseFields.find((allowed) => allowed === error.field)
      : undefined;
  const details: ExceptionDetails = {
    exception,
    ...(rule && { rule }),
    ...(field && { field }),
    ...(error instanceof SummaryLengthError &&
      Number.isSafeInteger(error.actualWords) &&
      error.actualWords >= 0 &&
      Number.isSafeInteger(error.allowedWords) &&
      error.allowedWords >= 0 && {
        actualWords: error.actualWords,
        allowedWords: error.allowedWords,
      }),
    ...(error instanceof ReviewFormatError &&
      isRiskArea(error.scoreArea) && { scoreArea: error.scoreArea }),
    description: rule
      ? reviewFormatDescriptions[rule]
      : (knownMessages.find((message) => message === error.message) ??
        descriptions[reason]),
    ...exceptionLocation(error),
  };
  let cause: unknown = error;
  for (let depth = 0; depth < 4 && cause instanceof Error; depth++) {
    const code = "code" in cause ? cause.code : undefined;
    const causeCode = runtimeCodes.find((known) => known === code);
    if (causeCode) return { ...details, causeCode };
    cause = cause.cause;
  }
  return details;
}
