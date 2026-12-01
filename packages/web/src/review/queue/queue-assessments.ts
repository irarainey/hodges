import type { ReviewReport } from "@workspace/core/contracts";
import {
  type PullSummary,
  type QueueDescriptionStatus,
  queueReview,
} from "@workspace/core/repositories";
import type { PullReviewState } from "../overview/pull-reviews";

interface QueueAssessment {
  level?: ReviewReport["level"];
  qualifier?: string;
  previous: boolean;
  description?: QueueDescriptionStatus | "Checking" | "No description";
}

export function queueAssessment(
  pr: PullSummary,
  state?: PullReviewState,
  details?: { descriptionKey?: string; description: string },
): QueueAssessment {
  // A live run or a details read takes precedence over the last list refresh,
  // including when it cleared an old rating and hasn't produced a new one yet.
  const live = !!(state?.report || state?.run || state?.revision);
  const source = live ? queueReview(state?.report) : pr;
  const previous =
    !!state?.outdatedHead ||
    source.descriptionStatus === "Out of date" ||
    source.reviewQualifier === "Previous review";
  let description: QueueAssessment["description"] = source.descriptionStatus;
  if (details && !details.description.trim()) description = "No description";
  else if (
    previous ||
    (details &&
      state?.report?.descriptionCheck &&
      state.report.descriptionCheck.key !== details.descriptionKey)
  )
    description = "Out of date";
  else if (
    state?.phase === "description" &&
    (!details || state.checkingDescriptionKey === details.descriptionKey)
  )
    description = "Checking";
  return {
    level: source.reviewLevel,
    qualifier: state?.outdatedHead
      ? "Review out of date: the PR head changed"
      : source.reviewQualifier,
    previous,
    description,
  };
}
