import type {
  CachedFileReport,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import type { PullSummary, PullTabBadges } from "@workspace/core/repositories";
import { summariseFileReviews } from "../review/files/file-list";
import {
  type createPullReviews,
  currentDescriptionStatus,
} from "../review/overview/pull-reviews";

export type SavedTabBadges = PullTabBadges &
  Pick<PullSummary, "version" | "descriptionVersion" | "headCommit">;

export function rememberTabBadges(
  reviews: ReturnType<typeof createPullReviews> | undefined,
  pr: PullSummary | undefined,
  details: ReviewedPullDetails | undefined,
  completed?: ReadonlyMap<string, CachedFileReport>,
  commitReviewLevel?: SavedTabBadges["commitReviewLevel"],
) {
  if (!reviews || !pr || !details?.version) return;
  const state = reviews.states.get(pr.number);
  if (!state || state.phase || state.revision !== details.revision) return;
  const { files, version, headCommit, descriptionVersion } = details;
  const status = details.description.trim()
    ? currentDescriptionStatus(state, details.descriptionKey)
    : undefined;
  reviews.update(pr.number, {
    tabBadges: {
      version,
      headCommit,
      descriptionVersion,
      changedFiles: { count: files.items.length, truncated: files.truncated },
      commitCount: {
        count: details.commits.items.length,
        truncated: details.commits.truncated,
      },
      reviewLevel: state.report?.level,
      commitReviewLevel,
      fileReviewLevel: summariseFileReviews(files.items, completed, headCommit)
        .highest,
      descriptionStatus: status === "Checking" ? undefined : status,
    },
  });
}

export function openingTabBadges(
  row: PullSummary | undefined,
  saved?: SavedTabBadges,
): SavedTabBadges {
  const last =
    saved?.version &&
    saved.version === row?.version &&
    (!row.headCommit || saved.headCommit === row.headCommit)
      ? saved
      : undefined;
  return {
    changedFiles: last?.changedFiles ?? row?.changedFiles,
    commitCount: last?.commitCount ?? row?.commitCount,
    reviewLevel: last ? last.reviewLevel : row?.reviewLevel,
    commitReviewLevel: last?.commitReviewLevel,
    fileReviewLevel: last ? last.fileReviewLevel : row?.fileReviewLevel,
    descriptionStatus: last
      ? row?.descriptionVersion &&
        last.descriptionVersion !== row.descriptionVersion
        ? "Not checked"
        : last.descriptionStatus
      : row?.descriptionStatus === "Not checked"
        ? undefined
        : row?.descriptionStatus,
  };
}
