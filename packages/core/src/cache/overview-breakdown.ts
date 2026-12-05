import {
  type CachedFileReport,
  type PullReport,
  usedFileContents,
} from "../contracts/reports";
import type { PullDetails } from "../pulls/context";
import {
  countFileRating,
  emptyFileBreakdown,
} from "../review/reports/file-breakdown";
import { excludedFileCategory } from "../review/reports/risk";
import { digest } from "./profile";
import type { CacheScope } from "./sqlite-store";

// Older reviews have no breakdown. Use their verified listing and generation,
// never a partial set of retained files or history from another comparison.
export function legacyOverviewBreakdown(
  store: CacheScope | undefined,
  url: string,
  number: number,
  revision: string,
  fileList: string | undefined,
  generation: string,
  profile: string,
  reviewedHead: string | undefined,
  coverage: NonNullable<PullReport["coverage"]>,
) {
  const cached = store?.get<{ details: PullDetails }>(
    url,
    "pr-details-v4",
    String(number),
  );
  if (
    !store ||
    !cached ||
    !reviewedHead ||
    cached.details.headCommit !== reviewedHead ||
    cached.details.revision !== revision ||
    digest(cached.details.files) !== fileList
  )
    return;
  const paths = new Set(
    cached.details.files.items
      .filter((f) => !excludedFileCategory(f.path))
      .map((f) => f.path),
  );
  if (
    paths.size !== coverage.listed ||
    cached.details.files.truncated !== coverage.listTruncated
  )
    return;
  const breakdown = emptyFileBreakdown();
  let reviewed = 0;
  for (const { path, report } of store.values<CachedFileReport>(
    url,
    JSON.stringify(["review-files", number, profile, generation]),
  )) {
    if (!paths.delete(path)) continue;
    if (
      report.previous ||
      report.reviewedHead !== reviewedHead ||
      (!coverage.contextualFiles && usedFileContents(report))
    )
      return;
    countFileRating(breakdown, report.level, report.findings);
    reviewed++;
  }
  if (reviewed === coverage.reviewed) return breakdown;
}
