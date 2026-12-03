import type { ReviewReport } from "@workspace/core/contracts";
import {
  outdatedReviewHead,
  type PullSummary,
  type QueueDescriptionStatus,
  queueReview,
} from "@workspace/core/repositories";
import type { PullReviewState } from "../overview/pull-reviews";

interface QueueAssessment {
  level?: ReviewReport["level"];
  qualifier?: string;
  previous: boolean;
  outdatedHead?: string;
  description?: QueueDescriptionStatus | "Checking" | "No description";
}

export function queueAssessment(
  pr: PullSummary,
  state?: PullReviewState,
  details?: { descriptionKey?: string; description: string },
): QueueAssessment {
  // A live run or a details read takes precedence over the last list refresh,
  // including when it cleared an old rating and hasn't produced a new one yet.
  const live = !!(state?.report || state?.run || state?.revision || details);
  const source = live ? queueReview(state?.report) : pr;
  const outdatedHead =
    state?.outdatedHead ??
    (!live || (!details && state?.run && !state.report)
      ? outdatedReviewHead(pr.outdatedHead, pr.headCommit)
      : undefined);
  const previous =
    !!outdatedHead || source.reviewQualifier === "Previous review";
  let description: QueueAssessment["description"] =
    source.descriptionStatus === "Out of date"
      ? "Not checked"
      : source.descriptionStatus;
  if (details && !details.description.trim()) description = "No description";
  else if (outdatedHead) description = "Out of date";
  else if (
    state?.phase === "description" &&
    (!details || state.checkingDescriptionKey === details.descriptionKey)
  )
    description = "Checking";
  else if (
    details &&
    state?.report?.descriptionCheck &&
    state.report.descriptionCheck.key !== details.descriptionKey
  )
    description = "Not checked";
  return {
    level: source.reviewLevel,
    qualifier: outdatedHead
      ? "Review out of date: the PR head changed"
      : source.reviewQualifier,
    previous,
    outdatedHead,
    description,
  };
}
