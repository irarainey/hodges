import type { AnalysisEngine } from "../../contracts/analysis-engine";
import type { DescriptionAssessment } from "../../contracts/reports";
import { recordHandledException } from "../../observability/host-diagnostics";
import type { ReviewJob } from "../job";
import { isReviewInterruption, reviewFailureKind } from "../models/retries";
import { reviewWithModels } from "../models/rubberduck";
import { ReviewModelsUnavailableError } from "../reports/errors";
import type { DescriptionEvidence } from "./description";

export async function assessWording(
  { reviewers, slots, signal, credentials, guidance }: ReviewJob,
  check: NonNullable<AnalysisEngine["checkDescription"]>,
  evidence: DescriptionEvidence,
) {
  const { value, ...status } = await reviewWithModels<DescriptionAssessment>(
    reviewers,
    slots,
    signal,
    (id, ...drafts) =>
      check(credentials, evidence, signal, id, guidance, ...drafts),
  ).catch((error: unknown) => {
    signal.throwIfAborted();
    if (
      isReviewInterruption(error) ||
      error instanceof ReviewModelsUnavailableError
    )
      throw error;
    recordHandledException("description-check", error);
    return {
      value: { verdict: null },
      ...(reviewFailureKind(error) === "timeout" && {
        timedOut: true as const,
      }),
    };
  });
  signal.throwIfAborted();
  return { ...value, ...status };
}
