import { compactReviewActivity } from "../review/overview/activity-label";
import type { BranchReviewState } from "./branch-reviews";
import type { Tracked } from "./branch-updates";

export function branchCard(
  state: BranchReviewState | undefined,
  tracking: Tracked | undefined,
  reading: boolean,
  readError: string,
  target?: string,
) {
  const activity =
    reading || (tracking?.change === "pending" && tracking.request)
      ? "Loading comparison"
      : state?.restoring
        ? "Checking saved reviews"
        : compactReviewActivity(state?.progress?.phase, state?.file?.phase);
  let status: string | undefined;
  if (readError) status = "Comparison unavailable";
  else if (tracking?.error) status = "Refresh failed";
  else if (state?.error || state?.file?.error) status = "Review failed";
  else if (!state?.review) {
    if (state?.completed.size) status = "Partially reviewed";
    else if (tracking?.unreviewedPush) status = "New commits";
    else if (state) status = "Not reviewed";
  }
  return {
    loadingDetails: reading,
    reviewing: !!state?.job,
    reviewFailed:
      !readError && !tracking?.error && !!(state?.error || state?.file?.error),
    error: readError || tracking?.error || state?.error || state?.file?.error,
    refreshing: reading || !!tracking?.request,
    target: state?.list.target ?? target,
    files: state?.list.files,
    commits: state?.list.commits,
    level: state?.review?.overview.level,
    activity,
    status,
  };
}
