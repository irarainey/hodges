import { failureReason } from "../../observability/failure";
import { isReviewInterruption, reviewFailureKind } from "../models/retries";
import {
  ReviewFormatError,
  ReviewModelsUnavailableError,
} from "../reports/errors";
import { ModelRetryDeferredError, ReviewError } from "../reports/parse";

export function blockFailure(
  error: unknown,
  stage: string,
  reusable: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (
    isReviewInterruption(error) ||
    error instanceof ReviewModelsUnavailableError
  )
    return error;
  const reason = failureReason(error);
  const explanation =
    error instanceof ReviewFormatError
      ? error.description
      : error instanceof ModelRetryDeferredError
        ? error.message
        : reason === "review-format"
          ? "The model returned an unreadable response."
          : reviewFailureKind(error) === "timeout"
            ? "The model timed out."
            : reason === "context_limit"
              ? "The input exceeded the model's context limit."
              : reason === "quota"
                ? "The provider's quota was reached."
                : reason === "authentication" || reason === "authorization"
                  ? "Check the model account's access."
                  : reason === "policy"
                    ? "The provider's policy blocked the request."
                    : "The model did not return a usable result.";
  const resume = reusable
    ? ` Choose Review again in this session to reuse ${reusable} completed ${reusable === 1 ? "block" : "blocks"} if the diff and settings still match.`
    : " Choose Review again to retry the file.";
  return new ReviewError(
    `${stage} ${explanation} No new file rating was saved.${resume}`,
    { cause: error },
  );
}
