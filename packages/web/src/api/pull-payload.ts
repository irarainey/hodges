import {
  isOverviewSources,
  isReviewNarrative,
  type PullOpenUpdate,
  type ReviewedPullDetails,
} from "@workspace/core/contracts";
import {
  isGitObjectId,
  isQueueDescriptionStatus,
  isRetryDelay,
  type PullPage,
  type PullTabBadges,
} from "@workspace/core/repositories";
import {
  isRiskScores,
  overallRisk,
  riskLevelLabels,
} from "@workspace/core/risk";
import {
  checkCachedReviews,
  count,
  record,
  validReviewCoverage,
  validTime,
} from "./review-payload";

function checkTabBadges(
  value: Record<string, unknown>,
): asserts value is Record<string, unknown> & PullTabBadges {
  for (const level of [
    value.reviewLevel,
    value.commitReviewLevel,
    value.fileReviewLevel,
  ])
    if (
      level !== undefined &&
      (typeof level !== "string" || !Object.hasOwn(riskLevelLabels, level))
    )
      throw new Error("Invalid review rating.");
  if (!validOptionalCount(value.commitCount))
    throw new Error("Invalid PR commit count.");
  if (!validOptionalCount(value.changedFiles))
    throw new Error("Invalid PR file count.");
  if (
    value.descriptionStatus !== undefined &&
    !isQueueDescriptionStatus(value.descriptionStatus)
  )
    throw new Error("Invalid PR description check status.");
}

function validOptionalCount(value: unknown) {
  return (
    value === undefined ||
    (record(value) &&
      count(value.count) &&
      typeof value.truncated === "boolean")
  );
}

export function checkPullFeedback<T>(value: T): T {
  if (record(value)) checkTabBadges(value);
  if (
    record(value) &&
    value.openedAt !== undefined &&
    !validTime(value.openedAt)
  )
    throw new Error("Invalid PR opening time.");
  if (
    record(value) &&
    ((value.updatedAt !== undefined && !validTime(value.updatedAt)) ||
      (value.headCommittedAt !== undefined &&
        !validTime(value.headCommittedAt)))
  )
    throw new Error("Invalid PR update time.");
  if (
    value !== null &&
    (!record(value) ||
      (value.fromFork !== undefined && value.fromFork !== true) ||
      (value.version !== undefined && typeof value.version !== "string") ||
      (value.outdatedHead !== undefined &&
        !isGitObjectId(value.outdatedHead)) ||
      (value.descriptionVersion !== undefined &&
        typeof value.descriptionVersion !== "string") ||
      (value.authoredByMe !== undefined &&
        typeof value.authoredByMe !== "boolean") ||
      (value.approvedByMe !== undefined &&
        typeof value.approvedByMe !== "boolean") ||
      (value.minimumApprovals !== undefined &&
        (!count(value.minimumApprovals) || value.minimumApprovals < 1)) ||
      (value.commentCount !== undefined && !count(value.commentCount)) ||
      (value.approvalCount !== undefined && !count(value.approvalCount)) ||
      (value.hasComments != null && typeof value.hasComments !== "boolean"))
  )
    throw new Error("Invalid PR comment or approval status.");
  return value;
}

export function checkPullPage(page: PullPage) {
  if (
    !page ||
    typeof page.more !== "boolean" ||
    !Array.isArray(page.items) ||
    (page.retryAfterMs !== undefined && !isRetryDelay(page.retryAfterMs))
  )
    throw new Error("Invalid PR page.");
  for (const pr of page.items) {
    if (
      !pr ||
      !Number.isSafeInteger(pr.number) ||
      pr.number < 1 ||
      typeof pr.title !== "string" ||
      typeof pr.author !== "string" ||
      typeof pr.source !== "string" ||
      typeof pr.target !== "string"
    )
      throw new Error("Invalid PR list item.");
    checkPullFeedback(pr);
  }
  return page;
}

function checkPullDescription(value: unknown) {
  if (
    !record(value) ||
    typeof value.title !== "string" ||
    typeof value.description !== "string"
  )
    throw new Error("Invalid PR description.");
  return { title: value.title, description: value.description };
}

export function checkPullOpenPreview(value: unknown): PullOpenUpdate {
  if (record(value) && "tabBadges" in value) {
    const badges = value.tabBadges;
    if (!record(badges)) throw new Error("Invalid PR tab badges.");
    checkTabBadges(badges);
    return { tabBadges: badges };
  }
  const wording = checkPullDescription(value);
  if (!record(value)) return wording;
  checkTabBadges(value);
  const preview = {
    ...wording,
    ...(value.changedFiles && { changedFiles: value.changedFiles }),
    ...(value.fileReviewLevel && { fileReviewLevel: value.fileReviewLevel }),
    ...(value.descriptionStatus && {
      descriptionStatus: value.descriptionStatus,
    }),
  };
  if (value.savedOverview === undefined) return preview;
  const overview = value.savedOverview;
  if (
    !record(overview) ||
    !isReviewNarrative(overview.summary, "whole PR") ||
    !isRiskScores(overview.scores)
  )
    throw new Error("Invalid saved PR overview.");
  const level = overallRisk(overview.scores);
  if (overview.level !== level)
    throw new Error("Invalid saved PR overview rating.");
  const sources = overview.sources;
  if (sources !== undefined && !isOverviewSources(sources, overview.summary))
    throw new Error("Invalid saved PR overview sources.");
  const coverage = overview.coverage;
  if (coverage !== undefined && !validReviewCoverage(coverage, "whole PR"))
    throw new Error("Invalid saved PR overview coverage.");
  return {
    ...preview,
    savedOverview: {
      summary: overview.summary,
      scores: overview.scores,
      level,
      ...(sources && { sources }),
      ...(coverage && { coverage }),
    },
  };
}

export function checkPullDetails(details: ReviewedPullDetails) {
  checkPullDescription(details);
  if (
    typeof details.commits?.truncated !== "boolean" ||
    !Array.isArray(details.commits.items) ||
    !details.commits.items.every(
      (commit) =>
        record(commit) &&
        typeof commit.id === "string" &&
        typeof commit.message === "string" &&
        (commit.soleParent === undefined || isGitObjectId(commit.soleParent)) &&
        (commit.committedAt === undefined || validTime(commit.committedAt)),
    )
  )
    throw new Error("Invalid PR commit list or commit time.");
  if (
    details.commitFileCounts !== undefined &&
    (!record(details.commitFileCounts) ||
      !Object.entries(details.commitFileCounts).every(
        ([id, value]) => isGitObjectId(id) && count(value),
      ))
  )
    throw new Error("Invalid commit file count.");
  if (
    typeof details.files?.truncated !== "boolean" ||
    !Array.isArray(details.files.items) ||
    !details.files.items.every(
      (file) =>
        record(file) &&
        typeof file.path === "string" &&
        typeof file.status === "string" &&
        (file.lastCommit === undefined || isGitObjectId(file.lastCommit)) &&
        (file.previousPath === undefined ||
          typeof file.previousPath === "string"),
    )
  )
    throw new Error("Invalid PR file list.");
  checkCachedReviews(details.cached);
  return checkPullFeedback(details);
}
