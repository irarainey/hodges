import type { ReviewReport } from "../../contracts/reports";

export const scorecards = {
  code: {
    correctness: { label: "Correctness and reliability", weight: 40 },
    security: { label: "Security", weight: 25 },
    maintainability: { label: "Design and maintainability", weight: 20 },
    performance: { label: "Performance and resources", weight: 15 },
  },
  document: {
    safety: { label: "Safety of guidance", weight: 40 },
    completeness: { label: "Completeness and consistency", weight: 35 },
    clarity: { label: "Clarity", weight: 25 },
  },
  configuration: {
    validity: { label: "Validity and effective settings", weight: 30 },
    exposure: { label: "Access and exposure", weight: 30 },
    compatibility: { label: "Consumer compatibility", weight: 25 },
    operations: { label: "Rollout and recovery", weight: 15 },
  },
  mixed: {
    outcome: { label: "End-to-end behaviour", weight: 35 },
    alignment: { label: "Agreement across files", weight: 25 },
    protection: { label: "Safety and access", weight: 25 },
    recovery: { label: "Rollout and recovery", weight: 15 },
  },
} as const;
type Cards = typeof scorecards;
export type ReviewProfile = keyof Cards;
export type FileReviewProfile = Exclude<ReviewProfile, "mixed">;
export type FileRiskArea = {
  [P in FileReviewProfile]: keyof Cards[P];
}[FileReviewProfile];
export type RiskArea = FileRiskArea | keyof Cards["mixed"];

export function isRiskArea(value: unknown): value is RiskArea {
  return (
    typeof value === "string" &&
    Object.values(scorecards).some((card) => Object.hasOwn(card, value))
  );
}

export function excludedFileCategory(path: string) {
  if (/\.(?:jpe?g|png|gif|webp|svgz?|avif|bmp|ico|tiff?)$/iu.test(path))
    return "image";
  if (/\.(?:csv|tsv|avro|parquet)$/iu.test(path)) return "data";
  if (/\.pdf$/iu.test(path)) return "pdf";
}

const sourceExtensions = new Set(
  [
    "js jsx mjs ts tsx mts cts vue svelte astro mdx htm scss less",
    "c h cc hh cpp hpp cxx hxx m mm zig kts scala groovy",
    "csx fs fsi fsx py pyi pyw erb rake pl pm lua r jl dart",
    "bash zsh fish psm1 cmd mk cmake gradle bzl asm s",
    "ex exs erl hrl hs lhs ml mli clj cljs cljc lisp el scm sol proto graphql gql",
  ]
    .join(" ")
    .split(" "),
);

export function fileReviewProfile(path: string): FileReviewProfile {
  if (excludedFileCategory(path))
    throw new Error("This file type is excluded from review.");
  const normalized = path.toLowerCase().replaceAll("\\", "/");
  const name = normalized.split("/").at(-1) ?? normalized;
  if (name.endsWith(".log")) return "document";
  if (
    /^(?:cmakelists\.txt|(?:gnu|bsd)?makefile|rakefile|gemfile|jenkinsfile|gradlew|mvnw)$/u.test(
      name,
    ) ||
    /\.(?:html|css|sass|php|sh|ps1|bat|java|class|kt|cs|vb|vbs|go|rs|rb|swift|sql|cjs)$/u.test(
      name,
    )
  )
    return "code";
  if (
    /^(?:requirements(?:[-.][\w.-]+)?|constraints(?:[-.][\w.-]+)?|robots)\.txt$/u.test(
      name,
    ) ||
    /(?:^|\/)(?:requirements|constraints)\/[^/]+\.txt$/u.test(normalized) ||
    name.startsWith(".env.") ||
    /\.config\.(?:js|ts)$/u.test(name)
  )
    return "configuration";
  if (
    /\.(?:md|markdown|mdown|mkd|rst|adoc|asciidoc|txt|text)$/u.test(name) ||
    /^(?:readme|changelog|changes|contributing|license|licence|copying|notice|authors|news|install|security|code_of_conduct)$/u.test(
      name,
    )
  )
    return "document";
  if (/^(?:dockerfile|containerfile)\./u.test(name)) return "configuration";
  const dot = name.lastIndexOf(".");
  return dot >= 0 && sourceExtensions.has(name.slice(dot + 1))
    ? "code"
    : "configuration";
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
export const riskLevelLabels = {
  ok: "OK",
  low: "Low",
  medium: "Medium",
  risky: "Risky",
  dangerous: "Dangerous",
  unrated: "Not rated",
} as const satisfies Record<ReviewReport["level"], string>;
export const riskLevelsAscending: readonly RiskLevel[] = Object.values(levels);
export function highestReviewLevel(
  levels: readonly (ReviewReport["level"] | undefined)[],
): ReviewReport["level"] | undefined {
  return (
    [...riskLevelsAscending]
      .reverse()
      .find((level) => levels.includes(level)) ??
    (levels.includes("unrated") ? "unrated" : undefined)
  );
}

type AreaScore = { score: RiskScore | null; reason: string };
type ScoresByProfile = {
  [P in ReviewProfile]: Record<keyof Cards[P], AreaScore>;
};
export type CodeScores = ScoresByProfile["code"];
export type RiskScores = ScoresByProfile[ReviewProfile];

function profileFromKeys(card: Record<string, unknown>): ReviewProfile {
  if ("correctness" in card) return "code";
  if ("clarity" in card) return "document";
  if ("validity" in card) return "configuration";
  return "mixed";
}

export function scorecardProfile(scores: RiskScores): ReviewProfile {
  return profileFromKeys(scores);
}

export function isRiskScores(
  value: unknown,
  profile?: ReviewProfile,
): value is RiskScores {
  return !("rule" in readRiskScores(value, profile));
}

export function readRiskScores(
  value: unknown,
  profile?: ReviewProfile,
  reasonChars = 240,
):
  | RiskScores
  | {
      rule:
        | "scorecard-shape"
        | "scorecard-missing-area"
        | "scorecard-extra-area"
        | "score-entry-shape"
        | "score-value"
        | "score-reason-empty"
        | "score-reason-multiline"
        | "score-reason-length";
      scoreArea?: RiskArea;
    } {
  if (!isRecord(value)) return { rule: "scorecard-shape" };
  const areas = Object.keys(
    scorecards[profile ?? profileFromKeys(value)],
  ) as RiskArea[];
  for (const scoreArea of areas)
    if (!Object.hasOwn(value, scoreArea))
      return { rule: "scorecard-missing-area", scoreArea };
  if (Object.keys(value).length !== areas.length)
    return { rule: "scorecard-extra-area" };
  for (const scoreArea of areas) {
    const item = value[scoreArea];
    if (
      !isRecord(item) ||
      !Object.hasOwn(item, "score") ||
      !Object.hasOwn(item, "reason") ||
      Object.keys(item).length !== 2
    )
      return { rule: "score-entry-shape", scoreArea };
    const { score, reason } = item;
    if (
      score !== null &&
      !(typeof score === "number" && Object.hasOwn(levels, score))
    )
      return { rule: "score-value", scoreArea };
    if (typeof reason !== "string" || !reason.trim())
      return { rule: "score-reason-empty", scoreArea };
    if (/[\r\n]/u.test(reason))
      return { rule: "score-reason-multiline", scoreArea };
    if (reason.length > Math.min(240, reasonChars))
      return { rule: "score-reason-length", scoreArea };
  }
  return value as RiskScores;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function overallRiskScore(scores: RiskScores): RiskScore | null {
  let highest: RiskScore = 0;
  let weighted = 0;
  let assessedWeight = 0;
  for (const { score, weight } of scorecardAreas(scores)) {
    if (score === null) continue;
    if (score > highest) highest = score;
    assessedWeight += weight;
    weighted += score * weight;
  }
  if (!assessedWeight) return null;
  if (highest === 0 || highest >= 3) return highest;
  // Only 1 or 2 can result here; a real regression never rounds down to OK.
  return weighted / assessedWeight >= 1.5 ? 2 : 1;
}

export function riskLevelFor(score: RiskScore | null): RiskLevel | "unrated" {
  return score === null ? "unrated" : levels[score];
}

export function overallRisk(scores: RiskScores): RiskLevel | "unrated" {
  return riskLevelFor(overallRiskScore(scores));
}

// Keep the badge compact; the report gives the full breakdown of evidence gaps.
export function queueRiskQualifier({ coverage, partialDiff }: ReviewReport) {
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
}

export function scorecardAreas(scores: RiskScores) {
  const card: Record<string, AreaScore> = scores;
  return Object.entries(scorecards[scorecardProfile(scores)]).map(
    ([key, area]) => ({
      key,
      ...area,
      ...card[key],
    }),
  );
}
