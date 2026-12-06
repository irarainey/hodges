import {
  type CachedFileReport,
  type FileReport,
  isDescriptionExplanation,
  isDescriptionNote,
  isDescriptionVerdict,
  isFileBreakdown,
  isFileFinding,
  isReviewChatId,
  isReviewNarrative,
  isWalkthrough,
  type PullReport,
  type ReviewBudget,
  type ReviewProgress,
  type ReviewResult,
  type ReviewSelection,
  withinFileFindingLimit,
} from "@workspace/core/contracts";
import {
  isGitObjectId,
  isQueueDescriptionStatus,
  type PullPage,
  type PullSummary,
} from "@workspace/core/repositories";
import {
  isRiskScores,
  overallRisk,
  type RiskScores,
  riskLevelLabels,
  riskLevelsAscending,
  scorecardProfile,
} from "@workspace/core/risk";

export type ReviewScope = ReviewBudget["scope"];

export function reviewScope(selection?: ReviewSelection): ReviewScope {
  return !selection ? "whole PR" : "commit" in selection ? "commit" : "file";
}

export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validTime(value: unknown) {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    Number.isFinite(new Date(value).getTime())
  );
}

export function checkTabBadges(
  value: Record<string, unknown>,
): asserts value is Record<string, unknown> &
  Pick<PullSummary, "changedFiles" | "descriptionStatus" | "fileReviewLevel"> {
  if (
    value.fileReviewLevel !== undefined &&
    (typeof value.fileReviewLevel !== "string" ||
      !Object.hasOwn(riskLevelLabels, value.fileReviewLevel))
  )
    throw new Error("Invalid file review rating.");
  if (
    value.changedFiles !== undefined &&
    (!record(value.changedFiles) ||
      !count(value.changedFiles.count) ||
      typeof value.changedFiles.truncated !== "boolean")
  )
    throw new Error("Invalid PR file count.");
  if (
    value.descriptionStatus !== undefined &&
    !isQueueDescriptionStatus(value.descriptionStatus)
  )
    throw new Error("Invalid PR description check status.");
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
        (typeof value.minimumApprovals !== "number" ||
          !Number.isSafeInteger(value.minimumApprovals) ||
          value.minimumApprovals < 1)) ||
      (value.commentCount !== undefined &&
        (typeof value.commentCount !== "number" ||
          !Number.isSafeInteger(value.commentCount) ||
          value.commentCount < 0)) ||
      (value.approvalCount !== undefined &&
        (typeof value.approvalCount !== "number" ||
          !Number.isSafeInteger(value.approvalCount) ||
          value.approvalCount < 0)) ||
      (value.hasComments != null && typeof value.hasComments !== "boolean"))
  )
    throw new Error("Invalid PR comment or approval status.");
  return value;
}

export function checkPullPage(page: PullPage) {
  if (!page || typeof page.more !== "boolean" || !Array.isArray(page.items))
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

function validPanelCoverage(value: unknown) {
  return (
    value === undefined ||
    (record(value) &&
      count(value.used) &&
      count(value.selected) &&
      value.used >= 1 &&
      value.used < value.selected &&
      value.selected <= 3 &&
      [
        "timeout",
        "unavailable",
        "reconciliation-timeout",
        "reconciliation-failed",
      ].some((reason) => reason === value.reason))
  );
}

function report(
  value: unknown,
  scope: ReviewScope,
): value is Record<string, unknown> & { scores: RiskScores } {
  return (
    record(value) &&
    validPanelCoverage(value.panelCoverage) &&
    isReviewNarrative(value.summary, scope) &&
    (value.chatId === undefined || isReviewChatId(value.chatId)) &&
    !("rationale" in value) &&
    (value.model === undefined || typeof value.model === "string") &&
    (value.usedModels === undefined ||
      (Array.isArray(value.usedModels) &&
        value.usedModels.length > 0 &&
        value.usedModels.every(
          (id) => typeof id === "string" && id.trim().length > 0,
        ))) &&
    (value.reviewedAt === undefined ||
      (count(value.reviewedAt) && value.reviewedAt <= 8.64e15)) &&
    (value.previous === undefined || value.previous === true) &&
    (value.partialDiff === undefined || value.partialDiff === true) &&
    isRiskScores(value.scores) &&
    value.level === overallRisk(value.scores)
  );
}

function fileReport(value: unknown): value is FileReport {
  if (!report(value, "file") || scorecardProfile(value.scores) === "mixed")
    return false;
  const { findings, scores } = value;
  return (
    !(
      "coverage" in value ||
      "descriptionCheck" in value ||
      "walkthrough" in value ||
      "revision" in value ||
      "headCommit" in value ||
      "fileReviews" in value
    ) &&
    (value.reviewedHead === undefined || isGitObjectId(value.reviewedHead)) &&
    (value.context === undefined ||
      value.context === "deleted" ||
      value.context === "whole-file") &&
    (value.findingCheck === undefined ||
      value.findingCheck === "local" ||
      value.findingCheck === "related") &&
    (value.contentsDiff === undefined || value.contentsDiff === true) &&
    (value.reviewedChunks === undefined ||
      (count(value.reviewedChunks) &&
        value.reviewedChunks > 0 &&
        !value.partialDiff)) &&
    Array.isArray(findings) &&
    withinFileFindingLimit(findings) &&
    findings.every((finding) => isFileFinding(finding, scores))
  );
}

function cachedFile(value: unknown): value is CachedFileReport {
  return (
    record(value) &&
    typeof value.path === "string" &&
    typeof value.fingerprint === "string" &&
    (value.discussed === undefined || value.discussed === true) &&
    fileReport(value.report)
  );
}

export function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

const severities = new Set<string>([
  ...riskLevelsAscending,
  "unrated",
  "unavailable",
  "failed",
]);
export function validReviewCoverage(
  value: unknown,
  scope: ReviewScope,
): value is NonNullable<PullReport["coverage"]> {
  if (!record(value)) return false;
  const digest = value.digest;
  return (
    count(value.listed) &&
    count(value.reviewed) &&
    (value.breakdown === undefined ||
      (scope === "whole PR" &&
        value.reviewed <= value.listed &&
        isFileBreakdown(value.breakdown, value.reviewed))) &&
    (value.groupedFiles === undefined ||
      (scope === "whole PR" &&
        record(digest) &&
        value.reviewed > 0 &&
        value.reviewed <= value.listed &&
        value.groupedFiles === value.reviewed)) &&
    (value.reusedFiles === undefined ||
      (count(value.reusedFiles) && value.reusedFiles <= value.reviewed)) &&
    (value.contextualFiles === undefined || count(value.contextualFiles)) &&
    (value.overviewContextFiles === undefined ||
      count(value.overviewContextFiles)) &&
    (value.excludedFiles === undefined || count(value.excludedFiles)) &&
    count(value.partialDiffs) &&
    (value.failedReviews === undefined || count(value.failedReviews)) &&
    typeof value.listTruncated === "boolean" &&
    (value.metadataPartial === undefined ||
      typeof value.metadataPartial === "boolean") &&
    (digest === undefined ||
      (record(digest) &&
        count(digest.omittedFileDetails) &&
        (digest.omittedSeriousFiles === undefined ||
          count(digest.omittedSeriousFiles)) &&
        record(digest.bySeverity) &&
        Object.entries(digest.bySeverity).every(
          ([key, n]) => severities.has(key) && count(n),
        )))
  );
}

function validDescriptionCheck(value: unknown) {
  return (
    value === undefined ||
    (record(value) &&
      validPanelCoverage(value.panelCoverage) &&
      isDescriptionKey(value.key) &&
      (value.verdict === null
        ? value.note === undefined &&
          value.explanation === undefined &&
          (value.timedOut === undefined || value.timedOut === true)
        : isDescriptionVerdict(value.verdict) &&
          value.timedOut === undefined &&
          (value.explanation === undefined ||
            isDescriptionExplanation(value.explanation)) &&
          (value.note === undefined || isDescriptionNote(value.note))))
  );
}

export function isReviewResult(
  value: unknown,
  scope: ReviewScope,
): value is ReviewResult {
  if (scope === "file")
    return (
      fileReport(value) &&
      (!("overviewCurrent" in value) || value.overviewCurrent === true)
    );
  return (
    report(value, scope) &&
    !("findings" in value) &&
    validDescriptionCheck(value.descriptionCheck) &&
    (value.walkthrough === undefined ||
      (scope === "whole PR" &&
        isWalkthrough(value.walkthrough) &&
        (value.revision === undefined ||
          value.walkthrough.revision === value.revision) &&
        (value.headCommit === undefined ||
          value.walkthrough.head === value.headCommit))) &&
    (value.coverage === undefined ||
      validReviewCoverage(value.coverage, scope)) &&
    (value.revision === undefined || typeof value.revision === "string") &&
    (value.headCommit === undefined ||
      (typeof value.headCommit === "string" &&
        /^[a-f0-9]{40}$/i.test(value.headCommit))) &&
    (value.fileReviews === undefined ||
      (Array.isArray(value.fileReviews) && value.fileReviews.every(cachedFile)))
  );
}

export function checkCachedReviews(cached: unknown) {
  if (
    cached !== undefined &&
    !(
      record(cached) &&
      (cached.outdatedHead === undefined ||
        (typeof cached.outdatedHead === "string" &&
          /^[a-f0-9]{40}$/i.test(cached.outdatedHead))) &&
      (cached.pull === undefined || isReviewResult(cached.pull, "whole PR")) &&
      Array.isArray(cached.files) &&
      cached.files.every(cachedFile) &&
      (cached.commitHistory === undefined ||
        (Array.isArray(cached.commitHistory) &&
          cached.commitHistory.every(
            (item) =>
              record(item) &&
              typeof item.id === "string" &&
              /^[a-f0-9]{40}$/i.test(item.id) &&
              (item.reviewedAt === undefined || count(item.reviewedAt)) &&
              isReviewResult(item.report, "commit"),
          ))) &&
      (cached.commits === undefined ||
        (Array.isArray(cached.commits) &&
          cached.commits.every(
            (item) =>
              record(item) &&
              typeof item.id === "string" &&
              /^[a-f0-9]{40}$/i.test(item.id) &&
              (item.error === undefined
                ? isReviewResult(item.report, "commit")
                : typeof item.error === "string" && item.report === undefined),
          )))
    )
  )
    throw new Error("Invalid cached review.");
}

function isDescriptionKey(key: unknown) {
  return typeof key === "string" && /^[a-f0-9]{64}$/.test(key);
}

export function isReviewProgress(value: unknown): value is ReviewProgress {
  return (
    record(value) &&
    (value.revision === undefined || typeof value.revision === "string") &&
    ((value.kind === "synthesis" &&
      validDescriptionCheck(value.descriptionCheck)) ||
      (value.kind === "checking-description" && isDescriptionKey(value.key)) ||
      (value.kind === "files-listed" &&
        typeof value.total === "number" &&
        Number.isSafeInteger(value.total) &&
        value.total >= 0) ||
      (value.kind === "file-done" &&
        cachedFile(value.file) &&
        (value.reused === undefined || value.reused === true)) ||
      (value.kind === "file-error" &&
        typeof value.path === "string" &&
        typeof value.message === "string") ||
      (((value.kind === "file-start" &&
        (value.chunk === undefined ||
          (record(value.chunk) &&
            count(value.chunk.completed) &&
            count(value.chunk.total) &&
            value.chunk.total > 0 &&
            value.chunk.completed <= value.chunk.total))) ||
        (value.kind === "file-unavailable" &&
          (value.reason === undefined || typeof value.reason === "string"))) &&
        typeof value.path === "string"))
  );
}
