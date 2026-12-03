import {
  defaultReviewLength,
  type ReviewLength,
  reviewLengths,
} from "../../contracts/review-options";
import { RepositoryError } from "../../repository/errors";

export function validateReviewLength(value: unknown): ReviewLength {
  if (value === undefined) return defaultReviewLength;
  const length = reviewLengths.find((option) => option === value);
  if (!length)
    throw new RepositoryError("Choose a short, medium or long review.");
  return length;
}

export function validateReviewModel(model: unknown): string | undefined {
  if (model === undefined) return undefined;
  if (
    typeof model !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/.test(model)
  )
    throw new RepositoryError(
      "Enter a valid model or deployment ID (up to 200 characters, without spaces).",
    );
  return model;
}

export const maxReviewModels = 3;

export const maxReviewRetries = 3;

export const assessmentTimeoutMs = 45_000;

export const panelAssessmentTimeoutMs = 60_000;

export const chatAttemptTimeoutMs = 60_000;
export const chatTimeout = { firstMs: chatAttemptTimeoutMs, maxMs: 240_000 };
export const connectionAttemptTimeoutMs = 15_000;
export const modelListAttemptTimeoutMs = 10_000;

export type ModelTimeout = number | { firstMs: number; maxMs: number };

export function modelAttemptTimeout(limit: ModelTimeout, retries: number) {
  const scale = 2 ** retries;
  return typeof limit === "number"
    ? limit * scale
    : Math.min(limit.firstMs * scale, limit.maxMs);
}

export function modelRetryDelay(round: number) {
  return 500 * 2 ** round;
}

function modelStageBudget(limit: ModelTimeout) {
  let total = modelAttemptTimeout(limit, 0);
  for (let retry = 1; retry <= maxReviewRetries; retry++)
    total += modelRetryDelay(retry - 1) + modelAttemptTimeout(limit, retry);
  return total;
}

// Leave time outside the model attempts for slot admission and other host work.
const requestOverheadMs = 30_000;
export const chatRequestTimeoutMs =
  modelStageBudget(chatTimeout) + requestOverheadMs;
export const connectionRequestTimeoutMs =
  modelStageBudget(connectionAttemptTimeoutMs) + requestOverheadMs;
export const modelListRequestTimeoutMs =
  modelStageBudget(modelListAttemptTimeoutMs) + requestOverheadMs;

// Commas cannot occur in a model ID. Single-model preference, API and cache
// keys therefore stay unchanged, while a panel keeps its lead model and order.
export function reviewModelProfile(ids: readonly string[]): string | undefined {
  if (ids.length === 1 && ids[0] === "") return undefined;
  if (!ids.length || ids.length > maxReviewModels || ids.some((id) => !id))
    throw new RepositoryError("Choose one to three models for Rubberduck.");
  if (new Set(ids).size !== ids.length)
    throw new RepositoryError("Choose each model only once.");
  ids.forEach(validateReviewModel);
  return ids.join(",");
}

export function validateReviewModelProfile(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "string" ||
    !value ||
    value.length > maxReviewModels * 201 - 1
  )
    throw new RepositoryError("Invalid review model selection.");
  return reviewModelProfile(value.split(","));
}

export function reviewRequestTimeout(
  profile: string | undefined,
  file: boolean,
) {
  const count = profile?.split(",").length ?? 1;
  if (!file) return (count === 1 ? 30 : 60) * 60_000;
  // With one available slot the reviewers and reconciliation run serially.
  // A serious finding also needs a single-model validation pass.
  return (
    (count === 1
      ? 2 * modelStageBudget(assessmentTimeoutMs)
      : (count + 2) * modelStageBudget(panelAssessmentTimeoutMs)) +
    requestOverheadMs
  );
}
