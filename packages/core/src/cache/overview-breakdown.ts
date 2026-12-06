import { type CachedFileReport, usedFileContents } from "../contracts/reports";
import type { PullDetails } from "../pulls/context";
import {
  countFileRating,
  emptyFileBreakdown,
} from "../review/reports/file-breakdown";
import { excludedFileCategory } from "../review/reports/risk";
import type { SavedPull } from "./history";
import { digest } from "./profile";
import { fileReportGroup, reviewFileList } from "./pull-evidence";
import type { CacheScope } from "./sqlite-store";

// Reconstruct older breakdowns only when displaying the overview, not its tab badge.
export function displayCoverage(
  store: CacheScope | undefined,
  url: string,
  number: number,
  head: { revision: { id: string }; fileList?: string; fileGeneration: string },
  profile: string,
  saved: SavedPull,
) {
  const { coverage } = saved.report;
  if (!coverage || coverage.breakdown) return coverage;
  const { reviewedHead } = saved;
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
    cached.details.revision !== head.revision.id ||
    digest(reviewFileList(cached.details.files)) !== head.fileList
  )
    return coverage;
  const paths = new Set(
    cached.details.files.items
      .filter((f) => !excludedFileCategory(f.path))
      .map((f) => f.path),
  );
  if (
    paths.size !== coverage.listed ||
    cached.details.files.truncated !== coverage.listTruncated
  )
    return coverage;
  const breakdown = emptyFileBreakdown();
  let reviewed = 0;
  for (const { path, report } of store.values<CachedFileReport>(
    url,
    fileReportGroup(number, profile, head.fileGeneration),
  )) {
    if (!paths.delete(path)) continue;
    if (
      report.previous ||
      report.reviewedHead !== reviewedHead ||
      (!coverage.contextualFiles && usedFileContents(report))
    )
      return coverage;
    countFileRating(breakdown, report.level, report.findings);
    reviewed++;
  }
  return reviewed === coverage.reviewed ? { ...coverage, breakdown } : coverage;
}
