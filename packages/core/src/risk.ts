import type { ReviewReport } from "./contracts";

export const riskAreaLabels = {
  architecture: "Architecture",
  security: "Security",
  maintainability: "Maintainability",
  performance: "Performance",
  complexity: "Complexity",
  correctness: "Correctness and reliability",
} as const;
export type RiskArea = keyof typeof riskAreaLabels;
export const documentAreaLabels = {
  accuracy: "Accuracy",
  clarity: "Clarity",
  completeness: "Completeness",
  safety: "Safety of guidance",
} as const;
export type ReviewProfile = "code" | "document";

export function fileReviewProfile(path: string): ReviewProfile {
  const name = path.split(/[\\/]/u).at(-1) ?? path;
  if (
    /^(?:cmakelists|requirements(?:[-.][\w.-]+)?|constraints(?:[-.][\w.-]+)?|robots)\.txt$/iu.test(
      name,
    ) ||
    /(?:^|\/)(?:requirements|constraints)\/[^/]+\.txt$/iu.test(path)
  )
    return "code";
  return /\.(?:md|markdown|mdown|mkd|rst|adoc|asciidoc|txt|text)$/iu.test(
    name,
  ) ||
    /^(?:readme|changelog|changes|contributing|license|licence|copying|notice|authors|news|install|security|code_of_conduct)$/iu.test(
      name,
    )
    ? "document"
    : "code";
}

const levels = {
  0: "ok",
  1: "low",
  2: "medium",
  3: "risky",
  4: "dangerous",
} as const;
export type RiskScore = keyof typeof levels;
export type RiskLevel = (typeof levels)[RiskScore];
export const riskLevelsAscending: readonly RiskLevel[] = Object.values(levels);
type AreaScore = { score: RiskScore | null; reason: string };
export type CodeScores = Record<RiskArea, AreaScore>;
export type RiskScores =
  | CodeScores
  | Record<keyof typeof documentAreaLabels, AreaScore>;

export function isRiskScores(
  value: unknown,
  profile?: ReviewProfile,
): value is RiskScores {
  const labels =
    profile === "document" ||
    (!profile && isRecord(value) && "accuracy" in value)
      ? documentAreaLabels
      : riskAreaLabels;
  const riskAreas = Object.keys(labels);
  if (!isRecord(value) || Object.keys(value).length !== riskAreas.length)
    return false;
  return riskAreas.every((area) => {
    const item = value[area];
    if (!isRecord(item) || Object.keys(item).length !== 2) return false;
    const { score, reason } = item;
    return (
      (score === null ||
        (typeof score === "number" && Object.hasOwn(levels, score))) &&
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
  for (const { score } of Object.values<AreaScore>(scores)) {
    if (score !== null && (highest === null || score > highest))
      highest = score;
  }

  return highest === null ? "unrated" : levels[highest];
}

// Keep the badge compact; the report gives the full breakdown of evidence gaps.
export function riskQualifier(
  { scores, coverage, partialDiff }: ReviewReport,
  view: "detail" | "queue" = "detail",
) {
  if (partialDiff) return "Partial diff";
  if (coverage) {
    if (coverage.failedReviews)
      return `${coverage.failedReviews} ${coverage.failedReviews === 1 ? "review" : "reviews"} failed`;
    const missing = coverage.listed - coverage.reviewed;
    if (missing > 0)
      return `${missing} ${missing === 1 ? "diff" : "diffs"} unavailable`;
    if (coverage.listTruncated) return "Incomplete file list";
    if (coverage.partialDiffs > 0)
      return `${coverage.partialDiffs} partial ${coverage.partialDiffs === 1 ? "diff" : "diffs"}`;
  }
  if (view === "detail") {
    const areas = Object.values<AreaScore>(scores);
    const scored = areas.filter(({ score }) => score !== null).length;
    if (scored > 0 && scored < areas.length)
      return `${scored} of ${areas.length} areas scored`;
    if (coverage?.metadataPartial) return "Partial PR text or history";
  }
}

export function scorecardAreas(scores: RiskScores) {
  function entries<K extends string>(
    labels: Record<K, string>,
    card: Record<K, AreaScore>,
  ) {
    return (Object.keys(labels) as K[]).map((key) => ({
      key,
      label: labels[key],
      ...card[key],
    }));
  }
  return "accuracy" in scores
    ? entries(documentAreaLabels, scores)
    : entries(riskAreaLabels, scores);
}
