import {
  isReviewNarrative,
  type PullOpenUpdate,
  type ReviewedPullDetails,
} from "@workspace/core/contracts";
import { isGitObjectId } from "@workspace/core/repositories";
import { isRiskScores, overallRisk } from "@workspace/core/risk";
import {
  checkCachedReviews,
  checkPullFeedback,
  checkTabBadges,
  count,
  record,
  validReviewCoverage,
  validTime,
} from "./review-payload";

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
  const coverage = overview.coverage;
  if (coverage !== undefined && !validReviewCoverage(coverage, "whole PR"))
    throw new Error("Invalid saved PR overview coverage.");
  return {
    ...preview,
    savedOverview: {
      summary: overview.summary,
      scores: overview.scores,
      level,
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
