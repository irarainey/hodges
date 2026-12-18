import type { PullDescription, PullDetails } from "../pulls/context";
import type {
  PullFeedback,
  PullTabBadges,
  PullVersions,
} from "../pulls/list/item";
import { isGitObjectId } from "../repository/object-id";
import type { FileBreakdown } from "../review/reports/file-breakdown";
import type { FileFinding } from "../review/reports/file-findings";
import { isReviewProse } from "../review/reports/prose";
import type { RiskLevel, RiskScores } from "../review/reports/risk";
import type { OverviewSources } from "./overview-sources";
import type { ReviewBudget } from "./review-options";

function plainLine(text: string) {
  return (
    text.length > 0 &&
    text === text.trim() &&
    !/[\r\n]|^(?:#{1,6}(?:\s|$)|[-+*](?:\s|$)|\d+[.)]\s|>|```|~~~|=+$|-+$)/u.test(
      text,
    ) &&
    !/^(?:\*\*|__)?(?:what changed|why this rating|summary)(?:\*\*|__)?\s*(?::|$)/iu.test(
      text,
    )
  );
}

export function withoutReviewBullets(text: string) {
  return text.replace(/^(?: {2})?- /gm, "");
}

function validReviewLines(
  value: string,
  accept: (text: string, bullet: boolean, index: number) => boolean,
) {
  let hasParent = false;
  return value.split(/\r?\n(?:\r?\n)?/u).every((line, index) => {
    const child = line.startsWith("  - ");
    if (child && !hasParent) return false;
    hasParent = child || line.startsWith("- ");
    return accept(withoutReviewBullets(line), hasParent, index);
  });
}

export function isReviewNarrative(
  value: unknown,
  scope?: ReviewBudget["scope"],
): value is string {
  if (typeof value !== "string") return false;
  if (scope !== "whole PR" || !value.includes("### "))
    return validReviewLines(value, plainLine);

  const headings = new Set<string>();
  let needsBody = false;
  const valid = validReviewLines(value, (line, bullet, index) => {
    if (!bullet && line.startsWith("### ")) {
      const title = line.slice(4);
      if (
        index === 0 ||
        value.startsWith("- ") ||
        needsBody ||
        !plainLine(title) ||
        !/\p{L}/u.test(title) ||
        !isReviewProse(title) ||
        /^(?:overview|implementation|configuration|tests?|risks?)[:.]?$/iu.test(
          title,
        ) ||
        headings.has(title.toLowerCase())
      )
        return false;
      headings.add(title.toLowerCase());
      needsBody = true;
      return true;
    }
    needsBody = false;
    return plainLine(line);
  });
  return valid && !needsBody && headings.size !== 1;
}

export interface PanelCoverage {
  used: number;
  selected: number;
  unavailableModels?: string[];
  reason:
    | "timeout"
    | "unavailable"
    | "reconciliation-timeout"
    | "reconciliation-failed";
}

interface ReviewSummary {
  reviewedAt?: number;
  usedModels?: string[];
  panelCoverage?: PanelCoverage;
  chatId?: string;
  previous?: true;
  model?: string;
  summary: string;
  scores: RiskScores;
  level: RiskLevel | "unrated";
  partialDiff?: true;
}

export interface FileReport extends ReviewSummary {
  sourceLine?: string;
  reviewedHead?: string;
  reviewedChunks?: number;
  contentsDiff?: true;
  context?: "whole-file" | "deleted";
  findingCheck?: "local" | "related";
  findings: FileFinding[];
  coverage?: never;
}

export function fileReviewAtHead(
  report: FileReport,
  head?: string,
): FileReport {
  return isGitObjectId(head) && head !== report.reviewedHead
    ? { ...report, reviewedHead: head }
    : report;
}

export const descriptionVerdicts = [
  "Clear",
  "Good description",
  "Misleading",
  "Incorrect",
] as const;

export type DescriptionVerdict = (typeof descriptionVerdicts)[number];

interface DescriptionExplanation {
  reason: string;
}

export interface DescriptionAssessment {
  verdict: DescriptionVerdict;
  explanation: DescriptionExplanation;
  note?: string;
}

function descriptionLine(value: unknown, maxChars: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= maxChars &&
    plainLine(value) &&
    isReviewProse(value) &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
  );
}

export function isDescriptionNote(value: unknown): value is string {
  return descriptionLine(value, 240);
}

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
export function descriptionReasonProblem(value: unknown) {
  if (typeof value !== "string") return "description-reason-format";
  if (
    value.length > 640 ||
    withoutReviewBullets(value).split(/\s+/u, 81).length > 80
  )
    return "description-reason-length";
  const valid = validReviewLines(value, (text, bullet, index) => {
    return (
      (index === 0 || bullet) &&
      descriptionLine(text, 640) &&
      /\p{L}/u.test(text) &&
      [...sentences.segment(text)].length <= 2 &&
      !descriptionVerdicts.some(
        (verdict) =>
          verdict.toLowerCase() === text.toLowerCase().replace(/[.!]$/u, ""),
      )
    );
  });
  if (!valid) return "description-reason-format";
}

export function isDescriptionExplanation(
  value: unknown,
): value is DescriptionExplanation {
  if (!value || typeof value !== "object" || !("reason" in value)) return false;
  const { reason } = value;
  return (
    !descriptionReasonProblem(reason) &&
    // Older saved explanations may still carry citations.
    (!("paths" in value) ||
      (Array.isArray(value.paths) &&
        value.paths.length <= 3 &&
        value.paths.every(
          (path) =>
            typeof path === "string" &&
            path.length > 0 &&
            path.length <= 4096 &&
            !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(path),
        ) &&
        new Set(value.paths).size === value.paths.length))
  );
}

export function isDescriptionVerdict(
  value: unknown,
): value is DescriptionVerdict {
  return descriptionVerdicts.some((verdict) => verdict === value);
}

export interface PullReport extends ReviewSummary {
  findings?: never;
  changeCount?: number;
  suggestedTitle?: string;
  sources?: OverviewSources;
  failedFilePaths?: string[];
  descriptionCheck?: {
    key: string;
    verdict: DescriptionVerdict | null;
    explanation?: DescriptionExplanation;
    note?: string;
    timedOut?: true;
    panelCoverage?: PanelCoverage;
  };
  coverage?: {
    listed: number;
    reviewed: number;
    breakdown?: FileBreakdown;
    reusedFiles?: number;
    contextualFiles?: number;
    overviewContextFiles?: number;
    groupedFiles?: number;
    excludedFiles?: number;
    failedReviews?: number;
    partialDiffs: number;
    listTruncated: boolean;
    metadataPartial?: boolean;
    digest?: {
      bySeverity: Partial<
        Record<RiskLevel | "unrated" | "unavailable" | "failed", number>
      >;
      omittedFileDetails: number;
      omittedSeriousFiles?: number;
    };
  };
}

export function completeFileReviewCoverage(coverage?: PullReport["coverage"]) {
  // An overview may get a patch excerpt even when every block was reviewed.
  return (
    !!coverage &&
    !coverage.listTruncated &&
    coverage.reviewed === coverage.listed
  );
}

export type ReviewReport = FileReport | PullReport;

export function descriptionCheckStatus(
  check: PullReport["descriptionCheck"],
): DescriptionVerdict | "Timed out" | "Unavailable" | "Not checked" {
  if (!check) return "Not checked";
  return check.verdict ?? (check.timedOut ? "Timed out" : "Unavailable");
}

export interface PullOpenPreview extends PullDescription, PullTabBadges {
  savedOverview?: Pick<
    PullReport,
    "summary" | "level" | "scores" | "coverage" | "sources"
  >;
}

export type PullOpenUpdate = { tabBadges: PullTabBadges } | PullOpenPreview;

export function usedFileContents(
  report: Pick<FileReport, "context" | "findingCheck" | "contentsDiff">,
) {
  return (
    report.contentsDiff ||
    report.context === "whole-file" ||
    report.findingCheck === "related"
  );
}

export interface CachedFileReport {
  path: string;
  fingerprint: string;
  report: FileReport;
  discussed?: true;
}

export interface CommitAuditEntry {
  id: string;
  report: PullReport;
  reviewedAt?: number;
}

export interface ReviewedPullDetails
  extends PullDetails,
    PullFeedback,
    PullVersions {
  snapshot?: string;
  descriptionKey?: string;
  cached?: {
    outdatedHead?: string;
    pull?: PullReport;
    files: CachedFileReport[];
    commitHistory?: CommitAuditEntry[];
    commits?: (
      | { id: string; report: PullReport; error?: never }
      | { id: string; error: string; report?: never }
    )[];
  };
}
