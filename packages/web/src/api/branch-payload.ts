import type {
  BranchComparison,
  BranchHead,
  BranchPage,
  BranchReview,
  BranchTargetTip,
} from "@workspace/core/contracts";
import {
  gitObjectIdFor,
  isPullDraft,
  parseRepository,
} from "@workspace/core/repositories";
import {
  count,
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

export function checkPullDraft(value: unknown) {
  if (!isPullDraft(value))
    throw new Error("Invalid request title or description.");
  return value;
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

function branchObjectId(url: string) {
  return gitObjectIdFor(parseRepository(url).provider);
}

function checkTip(value: unknown, url: string) {
  if (!branchObjectId(url)(value)) throw new Error("Invalid branch tip.");
  return value.toLowerCase();
}

export function checkBranchHead(value: BranchHead, url: string): BranchHead {
  if (!value || typeof value.mayRestore !== "boolean")
    throw new Error("Invalid branch tip.");
  return { head: checkTip(value.head, url), mayRestore: value.mayRestore };
}

export function checkBranchTarget(
  value: BranchTargetTip,
  url: string,
): BranchTargetTip {
  if (!value || !text(value.name)) throw new Error("Invalid branch target.");
  return { name: value.name, head: checkTip(value.head, url) };
}

export function checkBranchComparison(
  value: BranchComparison,
  branch: string,
  url: string,
) {
  const objectId = branchObjectId(url);
  const sameFormat = (id: unknown) =>
    objectId(id) && id.length === value.head.length;
  if (
    !value ||
    value.branch !== branch ||
    !text(value.defaultBranch) ||
    !objectId(value.head) ||
    ![value.base, value.mergeBase].every(sameFormat) ||
    !revision(value.revision) ||
    typeof value.files?.truncated !== "boolean" ||
    !Array.isArray(value.files.items) ||
    !value.files.items.every(
      (file) =>
        record(file) &&
        text(file.path) &&
        text(file.status) &&
        typeof file.partial === "boolean" &&
        (file.deferred === undefined ||
          (file.deferred === true &&
            file.partial &&
            file.patch === undefined)) &&
        (file.fullChangedLines === undefined ||
          (file.deferred === true &&
            text(file.fingerprint) &&
            count(file.fullChangedLines))) &&
        (file.fingerprint === undefined || text(file.fingerprint)) &&
        (file.patch === undefined || typeof file.patch === "string") &&
        (file.previousPath === undefined || text(file.previousPath)) &&
        (file.lastCommit === undefined || sameFormat(file.lastCommit)),
    ) ||
    typeof value.commits?.truncated !== "boolean" ||
    !Array.isArray(value.commits.items) ||
    !value.commits.items.every(
      (commit) =>
        record(commit) &&
        sameFormat(commit.id) &&
        typeof commit.message === "string" &&
        (commit.soleParent === undefined || sameFormat(commit.soleParent)) &&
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
      (cached.retainedFiles !== undefined &&
        !Array.isArray(cached.retainedFiles))
    )
      throw new Error("Invalid cached branch review.");
    const files = [...cached.files, ...(cached.retainedFiles ?? [])];
    if (
      !files.every(
        (file) =>
          isCachedFileReport(file, objectId) &&
          text(file.fingerprint) &&
          listed.get(file.path) === file.fingerprint &&
          !file.report.previous &&
          (file.report.reviewedHead === undefined ||
            file.report.reviewedHead === value.head),
      ) ||
      new Set(files.map((file) => file.path)).size !== files.length ||
      cached.retainedFiles?.some(
        (file) => file.report.reviewedHead !== value.head,
      ) ||
      (cached.overview !== undefined &&
        !isReviewResult(cached.overview, "whole PR", objectId))
    )
      throw new Error("Invalid cached branch review.");
  }
  return value;
}

export function checkBranchProgress(
  value: unknown,
  selectedRevision: string,
  url: string,
) {
  if (
    !isReviewProgress(value, branchObjectId(url)) ||
    value.revision !== selectedRevision
  )
    throw new Error("Invalid branch review progress.");
  return value;
}

export function checkBranchFileReview(
  value: unknown,
  path: string,
  url: string,
) {
  if (
    !isCachedFileReport(value, branchObjectId(url)) ||
    value.path !== path ||
    !text(value.fingerprint)
  )
    throw new Error("Invalid branch file review.");
  return value;
}

export function checkBranchReview(
  value: BranchReview,
  selectedRevision: string,
  url: string,
) {
  const objectId = branchObjectId(url);
  if (
    !value ||
    !revision(value.revision) ||
    value.revision !== selectedRevision ||
    !isReviewResult(value.overview, "whole PR", objectId) ||
    !Array.isArray(value.files) ||
    !value.files.every(
      (file) =>
        record(file) &&
        text(file.path) &&
        isReviewResult(file.report, "file", objectId),
    )
  )
    throw new Error("Invalid branch review.");
  if (value.retainedFiles !== undefined) {
    const failed = new Set(value.overview.failedFilePaths);
    const fresh = new Set(value.files.map((file) => file.path));
    if (
      !Array.isArray(value.retainedFiles) ||
      !value.retainedFiles.every(
        (file) =>
          isCachedFileReport(file, objectId) &&
          text(file.fingerprint) &&
          !file.report.previous &&
          objectId(file.report.reviewedHead) &&
          !fresh.has(file.path) &&
          failed.delete(file.path),
      )
    )
      throw new Error("Invalid retained branch file reviews.");
  }
  return value;
}
