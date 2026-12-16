import {
  completeFileReviewCoverage,
  type FileReport,
  type PullReport,
  usedFileContents,
} from "../../contracts/reports";
import { changedDiffLines } from "../../diff/lines";
import type { FindingCheck } from "../../diff/patch";
import type { FileSummary, PullDetails } from "../../pulls/context";
import { isComparisonAtHead } from "../../repository/object-id";
import { reviewMetadata } from "../reports/parse";
import {
  fileReviewProfile,
  type ReviewProfile,
  type RiskLevel,
  type RiskScore,
} from "../reports/risk";
import {
  appendWithinBudget,
  digest,
  displayPath,
  jsonBytes,
} from "./evidence-digest";
import type { FindingCounts, OverviewNote } from "./groups";
import type { OverviewSource } from "./source-context";

export type Assessment = Pick<
  FileReport,
  "summary" | "scores" | "findings" | "context" | "findingCheck" | "sourceLine"
>;

export type Coverage = NonNullable<PullReport["coverage"]>;

export type Severity = RiskLevel | "unrated" | "unavailable" | "failed";

type OverviewFile = FileSummary & { matchingTextPath?: string };

export type ChangeEvidence = OverviewFile &
  (
    | {
        patch: string;
        partial: boolean;
        review: Assessment;
        fullChangedLines?: number;
      }
    | { unavailable: string }
    | { reviewFailed: true; partial: boolean }
  );

export type DigestFinding = OverviewFile & {
  severity: Severity;
  partial?: true;
  summary?: string;
  findings?: {
    area: string;
    score: number | null;
    reason: string;
    side?: "before" | "after";
    startLine?: number;
    endLine?: number;
  }[];
  unavailable?: string;
};

export interface PullEvidence {
  revision?: string;
  branchComparison?: true;
  expectedChangeCount?: number;
  title?: string;
  description?: string;
  checkedContext?: string;
  partial: boolean;
  scope: "whole PR" | "commit";
  reviewedChangedLines: number;
  highestFileScore: RiskScore | null;
  commitMinimum?: {
    score: 3 | 4;
    path: string;
    finding: FileReport["findings"][number];
    excerpt: string;
    related?: FindingCheck["related"];
  };
  reviewedTip?: { score: RiskScore; summary: string };
  profile: ReviewProfile;
  changes: (ChangeEvidence | DigestFinding)[];
  coverage: Coverage;
  pathChanges?: {
    listedRenames: number;
    unreviewedRenames: number;
    matchingTextPairs: number;
  };
  largestFolders?: { folder: string; files: number }[];
  postChangeFiles?: OverviewSource[];
  groupOutcomes?: OverviewNote[];
  findingsByKind?: FindingCounts;
}

// Bound the entire JSON payload (including escaping and multibyte paths), not
// just the patch text. Count array separators as each row is admitted.
export const maxPullEvidenceBytes = 32_000;

export function pullEvidence(
  details: PullDetails,
  changes: ChangeEvidence[],
  scope: PullEvidence["scope"],
  excludedFiles: number,
  highestFileScore: RiskScore | null,
  contextReserve: number,
  reviewedTip?: PullEvidence["reviewedTip"],
  commitMinimum?: PullEvidence["commitMinimum"],
  metadata: Pick<
    PullEvidence,
    "title" | "description" | "checkedContext" | "partial" | "branchComparison"
  > = scope === "commit" ? reviewMetadata(details) : { partial: false },
  expectedChangeCount?: number,
) {
  const failed = changes.filter((change) => "reviewFailed" in change).length;
  const contextualFiles = changes.filter(
    (change) => "review" in change && usedFileContents(change.review),
  ).length;
  const coverage: Coverage = {
    listed: changes.length,
    ...(excludedFiles && { excludedFiles }),
    reviewed: changes.filter((change) => "review" in change).length,
    ...(contextualFiles && { contextualFiles }),
    ...(failed && { failedReviews: failed }),
    partialDiffs: changes.filter(
      (change) => "partial" in change && change.partial,
    ).length,
    listTruncated: details.files.truncated,
    ...(metadata.partial && { metadataPartial: true }),
  };
  const firstProfile = changes.length
    ? fileReviewProfile(changes[0].path)
    : undefined;
  const evidence: PullEvidence = {
    ...(scope === "whole PR" &&
      details.revision && { revision: details.revision }),
    ...metadata,
    ...(scope === "whole PR" &&
      expectedChangeCount !== undefined &&
      isComparisonAtHead(details.revision, details.headCommit) &&
      completeFileReviewCoverage(coverage) && { expectedChangeCount }),
    highestFileScore,
    ...(commitMinimum && { commitMinimum }),
    ...(reviewedTip && { reviewedTip }),
    reviewedChangedLines: changes.reduce(
      (total, change) =>
        total +
        ("patch" in change
          ? (change.fullChangedLines ?? changedDiffLines(change.patch).length)
          : 0),
      0,
    ),
    partial:
      metadata.partial ||
      coverage.listTruncated ||
      coverage.reviewed < coverage.listed ||
      coverage.partialDiffs > 0,
    scope,
    profile:
      firstProfile &&
      !coverage.listTruncated &&
      changes.every(({ path }) => fileReviewProfile(path) === firstProfile)
        ? firstProfile
        : "mixed",
    coverage,
    changes: [],
  };
  // Keep complete assessments and patches if they leave room for even a
  // small source excerpt. A sampled digest can reserve more room for source.
  const rawLimit = maxPullEvidenceBytes - Math.min(1024, contextReserve);
  const digestLimit = maxPullEvidenceBytes - contextReserve;
  if (jsonBytes(evidence) > rawLimit)
    return digest(evidence, changes, digestLimit);
  const append = appendWithinBudget(evidence, rawLimit);
  for (const change of changes) {
    // A single unbounded provider field cannot fit, even before JSON escaping.
    if (
      Object.values(change).some(
        (value) => typeof value === "string" && value.length >= rawLimit,
      )
    )
      return digest(evidence, changes, digestLimit);
    if ("review" in change) {
      const { summary, scores, findings, context } = change.review;
      if (
        append({
          ...change,
          ...(commitMinimum && { path: displayPath(change.path) }),
          review: { summary, scores, findings, ...(context && { context }) },
        })
      )
        continue;
    } else if (append(change)) continue;
    return digest(evidence, changes, digestLimit);
  }
  return evidence;
}
