import type { ReviewModel } from "../../contracts/review-options";
import { recordHandledException } from "../../observability/host-diagnostics";
import { ReviewModelsUnavailableError } from "../reports/errors";
import { isReviewInterruption } from "./retries";

type Selection = { models: readonly string[]; unavailable: string[] };
export type Reviewers = () => Promise<Selection>;

// Access can change after discovery. A 403/404 alone is not evidence that
// the model was withdrawn; only translate explicit model-specific failures.
export function copilotModelError(error: unknown, model?: string) {
  const data =
    error && typeof error === "object" && "data" in error
      ? error.data
      : undefined;
  const unavailable = (code: unknown) =>
    code === "model_not_supported" ||
    code === "model_not_found" ||
    code === "model_not_enabled";
  if (
    model &&
    data &&
    typeof data === "object" &&
    (("errorCode" in data && unavailable(data.errorCode)) ||
      ("providerErrorCode" in data && unavailable(data.providerErrorCode)))
  )
    return new ReviewModelsUnavailableError([model]);
  return error;
}

// Check on the first assessment, not on cache reads. Concurrent stages share
// the lookup, but a new review always gets a fresh account-specific list.
export function reviewModelSelection(
  selected: string[],
  signal: AbortSignal,
  list?: () => Promise<ReviewModel[]>,
): Reviewers {
  let pending: Promise<Selection> | undefined;
  async function check(): Promise<Selection> {
    if (!selected.length || !list) return { models: selected, unavailable: [] };
    let catalog: ReviewModel[];
    try {
      catalog = await list();
    } catch (error) {
      signal.throwIfAborted();
      if (isReviewInterruption(error)) throw error;
      // Discovery being offline does not mean inference is offline.
      recordHandledException("model-catalog", error);
      return { models: selected, unavailable: [] };
    }
    signal.throwIfAborted();
    const enabled = new Set(catalog.map(({ id }) => id));
    const models = selected.filter((id) => enabled.has(id));
    if (!models.length) throw new ReviewModelsUnavailableError(selected);
    return { models, unavailable: selected.filter((id) => !enabled.has(id)) };
  }
  return () => (pending ??= check());
}
