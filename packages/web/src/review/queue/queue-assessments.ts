import type { ReviewReport } from "@workspace/core/contracts";
import {
  outdatedReviewHead,
  type PullSummary,
  queueReview,
} from "@workspace/core/repositories";
import type { PullReviewState } from "../overview/pull-reviews";

interface QueueAssessment {
  level?: ReviewReport["level"];
  qualifier?: string;
  outdatedHead?: string;
  replacingOutdated: boolean;
}

export function queueAssessment(
  pr: PullSummary,
  state?: PullReviewState,
  hasDetails = false,
): QueueAssessment {
  // A live run or a details read takes precedence over the last list refresh,
  // including when it cleared an old rating and hasn't produced a new one yet.
  const live = !!(state?.report || state?.run || state?.revision || hasDetails);
  const source = live ? queueReview(state?.report) : pr;
  const outdatedHead =
    state?.outdatedHead ??
    (!live || (!hasDetails && state?.run && !state.report)
      ? outdatedReviewHead(pr.outdatedHead, pr.headCommit)
      : undefined);
  const replacingOutdated =
    !!outdatedHead && !!(state?.files || state?.overviewOnly);
  return {
    level: replacingOutdated ? undefined : source.reviewLevel,
    qualifier: outdatedHead
      ? "Review out of date: the head commit changed"
      : source.reviewQualifier,
    outdatedHead,
    replacingOutdated,
  };
}
