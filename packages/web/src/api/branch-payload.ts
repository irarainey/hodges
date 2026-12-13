import type {
  BranchComparison,
  BranchPage,
  BranchReview,
} from "@workspace/core/contracts";
import { isGitObjectId } from "@workspace/core/repositories";
import {
  isCachedFileReport,
  isReviewProgress,
  isReviewResult,
  record,
  validTime,
} from "./review-payload";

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
    (page.cursor !== undefined &&
      (!page.more || !text(page.cursor) || page.cursor.length > 2048)) ||
    !Array.isArray(page.branches) ||
    !page.branches.every(text)
  )
    throw new Error("Invalid branch page.");
  return page;
}

export function checkBranchHead(value: unknown) {
  if (!isGitObjectId(value)) throw new Error("Invalid branch tip.");
  return value.toLowerCase();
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
        (file.fingerprint === undefined || text(file.fingerprint)) &&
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
  if (value.cached !== undefined) {
    const listed = new Map(
      value.files.items.map((file) => [file.path, file.fingerprint]),
    );
    const cached = value.cached;
    if (
      !record(cached) ||
      !Array.isArray(cached.files) ||
      !cached.files.every(
        (file) =>
          isCachedFileReport(file) &&
          text(file.fingerprint) &&
          listed.get(file.path) === file.fingerprint &&
          !file.report.previous &&
          (file.report.reviewedHead === undefined ||
            file.report.reviewedHead === value.head),
      ) ||
      new Set(cached.files.map((file) => file.path)).size !==
        cached.files.length ||
      (cached.overview !== undefined &&
        !isReviewResult(cached.overview, "whole PR"))
    )
      throw new Error("Invalid cached branch review.");
  }
  return value;
}

export function checkBranchProgress(value: unknown, selectedRevision: string) {
  if (!isReviewProgress(value) || value.revision !== selectedRevision)
    throw new Error("Invalid branch review progress.");
  return value;
}

export function checkBranchFileReview(value: unknown, path: string) {
  if (
    !isCachedFileReport(value) ||
    value.path !== path ||
    !text(value.fingerprint)
  )
    throw new Error("Invalid branch file review.");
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
