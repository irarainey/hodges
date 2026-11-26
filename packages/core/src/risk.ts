import type { PullReport } from "./contracts";

export const riskAreaLabels = {
  architecture: "Architecture",
  security: "Security",
  maintainability: "Maintainability",
  performance: "Performance",
  complexity: "Complexity",
  correctness: "Correctness and reliability",
} as const;
export type RiskArea = keyof typeof riskAreaLabels;
const riskAreas = Object.keys(riskAreaLabels) as RiskArea[];

const levels = { 1: "low", 2: "medium", 3: "risky", 4: "dangerous" } as const;
export type RiskScore = keyof typeof levels;
export type RiskLevel = (typeof levels)[RiskScore];
export type RiskScores = Record<
  RiskArea,
  { score: RiskScore | null; reason: string }
>;

export function isRiskScores(value: unknown): value is RiskScores {
  if (!isRecord(value) || Object.keys(value).length !== riskAreas.length)
    return false;
  return riskAreas.every((area) => {
    const item = value[area];
    if (!isRecord(item) || Object.keys(item).length !== 2) return false;
    const { score, reason } = item;
    return (
      (score === null ||
        score === 1 ||
        score === 2 ||
        score === 3 ||
        score === 4) &&
      typeof reason === "string" &&
      !!reason.trim() &&
      reason.length <= 240 &&
      !/[\r\n]/u.test(reason)
    );
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function overallRisk(scores: RiskScores): RiskLevel | "unrated" {
  let highest: RiskScore | null = null;
  for (const area of riskAreas) {
    const { score } = scores[area];
    if (score !== null && (highest === null || score > highest))
      highest = score;
  }

  return highest === null ? "unrated" : levels[highest];
}

// Keep the badge compact; the report gives the full breakdown of evidence gaps.
export function riskQualifier({ scores, coverage, partialDiff }: PullReport) {
  if (partialDiff) return "Partial diff";
  if (coverage) {
    const missing = coverage.listed - coverage.reviewed;
    if (missing > 0)
      return `${missing} ${missing === 1 ? "diff" : "diffs"} unavailable`;
    if (coverage.listTruncated) return "Incomplete file list";
    if (coverage.partialDiffs > 0)
      return `${coverage.partialDiffs} partial ${coverage.partialDiffs === 1 ? "diff" : "diffs"}`;
  }
  const scored = riskAreas.filter((area) => scores[area].score !== null).length;
  if (scored > 0 && scored < riskAreas.length)
    return `${scored} of ${riskAreas.length} areas scored`;
  if (coverage?.metadataPartial) return "Partial PR text or history";
}
