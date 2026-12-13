import type {
  BranchComparison,
  BranchPage,
  BranchReview,
} from "@workspace/core/contracts";
import { isGitObjectId } from "@workspace/core/repositories";
import { isReviewResult, record, validTime } from "./review-payload";

function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function revision(value: unknown) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function checkBranchPage(page: BranchPage) {
  if (
    !page ||
    !text(page.defaultBranch) ||
    typeof page.more !== "boolean" ||
    !Array.isArray(page.branches) ||
    !page.branches.every(text)
  )
    throw new Error("Invalid branch page.");
  return page;
}

export function checkBranchComparison(value: BranchComparison, branch: string) {
  if (
    !value ||
    value.branch !== branch ||
    !text(value.defaultBranch) ||
    ![value.head, value.base, value.mergeBase].every(isGitObjectId) ||
    !revision(value.revision) ||
    typeof value.files?.truncated !== "boolean" ||
    !Array.isArray(value.files.items) ||
    !value.files.items.every(
      (file) =>
        record(file) &&
        text(file.path) &&
        text(file.status) &&
        typeof file.partial === "boolean" &&
        (file.patch === undefined || typeof file.patch === "string") &&
        (file.previousPath === undefined || text(file.previousPath)) &&
        (file.lastCommit === undefined || isGitObjectId(file.lastCommit)),
    ) ||
    typeof value.commits?.truncated !== "boolean" ||
    !Array.isArray(value.commits.items) ||
    !value.commits.items.every(
      (commit) =>
        record(commit) &&
        isGitObjectId(commit.id) &&
        typeof commit.message === "string" &&
        (commit.soleParent === undefined || isGitObjectId(commit.soleParent)) &&
        (commit.committedAt === undefined || validTime(commit.committedAt)),
    )
  )
    throw new Error("Invalid branch comparison.");
  return value;
}

export function checkBranchReview(
  value: BranchReview,
  selectedRevision: string,
) {
  if (
    !value ||
    !revision(value.revision) ||
    value.revision !== selectedRevision ||
    !isReviewResult(value.overview, "whole PR") ||
    !Array.isArray(value.files) ||
    !value.files.every(
      (file) =>
        record(file) && text(file.path) && isReviewResult(file.report, "file"),
    )
  )
    throw new Error("Invalid branch review.");
  return value;
}
