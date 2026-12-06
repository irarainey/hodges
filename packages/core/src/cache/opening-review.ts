import type { ReviewLength } from "../contracts/review-options";
import type { PullDetails } from "../pulls/context";
import type { ReviewHistory } from "./history";
import { profileKey } from "./profile";
import type { RevisionEntries } from "./revision-entries";

export function openingReview(
  revisions: RevisionEntries,
  history: ReviewHistory,
  url: string,
  number: number,
  comparison: Pick<PullDetails, "headCommit" | "revision" | "queueStamp">,
  model?: string,
  length?: ReviewLength,
  guidance?: string,
) {
  const tip = revisions.reviewedTip(
    url,
    number,
    comparison.queueStamp,
    model,
    length,
    guidance,
    true,
    comparison.revision,
  );
  const saved = tip ?? history.lastPull(url, number);
  const current =
    !!tip &&
    !!comparison.revision &&
    tip.revision === comparison.revision &&
    !!comparison.headCommit &&
    tip.reviewedHead === comparison.headCommit;
  return {
    saved,
    current,
    file: revisions.tabLevel(
      url,
      number,
      comparison,
      profileKey(model, length, guidance),
    ),
    commit: history.matchingHeadCommit(url, number, comparison)?.report.level,
    coverage: () => (current ? tip.displayCoverage() : saved?.report.coverage),
  };
}
