import {
  completeFileReviewCoverage,
  type PullReport,
} from "../contracts/reports";
import { walkthroughComparison } from "../contracts/walkthrough";
import type { PullDetails } from "../pulls/context";
import { RepositoryError } from "../repository/errors";
import { digest } from "./profile";

export type SavedOverviewCount = { comparison: string; count: number };

// Keep only the number, never a previous model's findings or private prose.
export function overviewCountSlot(
  details: PullDetails,
  read: () => SavedOverviewCount | undefined,
  write: (value: SavedOverviewCount) => void,
) {
  if (
    details.files.truncated ||
    !walkthroughComparison(details.headCommit, details.revision)
  )
    return;
  const files = details.files.items
    .map(({ path, previousPath, status }) =>
      JSON.stringify([path, previousPath, status]),
    )
    .sort();
  const comparison = digest([details.revision, files]);
  function current() {
    const saved = read();
    return saved?.comparison === comparison ? saved.count : undefined;
  }
  return {
    current,
    save(report: PullReport) {
      const { coverage, changeCount } = report;
      if (changeCount === undefined || !completeFileReviewCoverage(coverage))
        return;
      const previous = current();
      if (previous !== undefined && previous !== changeCount)
        throw new RepositoryError(
          "Another overview established a different change count for this comparison. Rewrite the overview.",
        );
      write({ comparison, count: changeCount });
    },
  };
}
