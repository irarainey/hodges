import { createHash } from "node:crypto";
import type { FileReport, PullReport } from "./contracts";
import { usedFileContents } from "./contracts";
import { changedDiffLines, findingLines } from "./diff-lines";
import type { FindingCheck } from "./file-change";
import { type OverviewSource, overviewContext } from "./overview-context";
import type { FileSummary, PullDetails } from "./pull-details";
import {
  reviewMetadata,
  supportedAggregate,
  UnsupportedAggregateRating,
} from "./pull-report";
import {
  fileReviewProfile,
  overallRisk,
  overallRiskScore,
  type ReviewProfile,
  type RiskLevel,
  type RiskScore,
  type RiskScores,
  riskLevelFor,
  riskLevelsAscending,
  scorecardAreas,
  scorecards,
} from "./risk";

type Assessment = Pick<
  FileReport,
  "summary" | "scores" | "findings" | "context" | "findingCheck"
>;
type Coverage = NonNullable<PullReport["coverage"]>;
type Severity = RiskLevel | "unrated" | "unavailable" | "failed";
export type ChangeEvidence = FileSummary &
  (
    | { patch: string; partial: boolean; review: Assessment }
    | { unavailable: string }
    | { reviewFailed: true; partial: boolean }
  );

type DigestFinding = FileSummary & {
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
  title: string;
  description: string;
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
  largestFolders?: { folder: string; files: number }[];
  postChangeFiles?: OverviewSource[];
}

// Bound the entire JSON payload (including escaping and multibyte paths), not
// just the patch text. Count array separators as each row is admitted.
export const maxPullEvidenceBytes = 32_000;
const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
function appendWithinBudget(evidence: PullEvidence, limit: number) {
  let bytes = jsonBytes(evidence);
  return (change: PullEvidence["changes"][number]) => {
    const extra = jsonBytes(change) + Number(evidence.changes.length > 0);
    if (bytes + extra > limit) return false;
    evidence.changes.push(change);
    bytes += extra;
    return true;
  };
}

function excerpt(text: string, chars: number) {
  if (text.length <= chars) return text;
  return `${text.slice(0, chars - 1).replace(/[\uD800-\uDBFF]$/u, "")}…`;
}

function displayPath(path: string) {
  if (path.length <= 160) return path;
  const id = createHash("sha256")
    .update(path, "utf16le")
    .digest("hex")
    .slice(0, 16);
  return `${excerpt(path, 60)}[${id}]…${path.slice(-80).replace(/^[\uDC00-\uDFFF]/u, "")}`;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function digestRow(change: ChangeEvidence): DigestFinding {
  const file = {
    path: displayPath(change.path),
    status: excerpt(change.status, 32),
    ...(change.previousPath && {
      previousPath: displayPath(change.previousPath),
    }),
  };
  if ("unavailable" in change)
    return {
      ...file,
      severity: "unavailable",
      unavailable: excerpt(change.unavailable, 160),
    };
  if ("reviewFailed" in change)
    return {
      ...file,
      severity: "failed",
      ...(change.partial && { partial: true }),
    };
  const { scores, summary, findings } = change.review;
  const areas = scorecardAreas(scores).sort(
    (x, y) =>
      (y.score ?? -1) - (x.score ?? -1) ||
      y.weight - x.weight ||
      compare(x.key, y.key),
  );
  return {
    ...file,
    severity: overallRisk(scores),
    ...(change.partial && { partial: true }),
    summary: excerpt(summary, 200),
    // Routine edits need only their description. Keep serious consequences once,
    // preferring specific line comments over repeating the same score reason.
    ...((areas[0].score === null || areas[0].score >= 2) && {
      findings: areas
        .filter(({ score }, index) => !index || (score ?? -1) >= 3)
        .flatMap(({ key: area, score, reason }) => {
          const notes = findings.filter((f) => f.area === area);
          return notes.length
            ? notes.map(({ kind, side, startLine, endLine, comment }) => ({
                area,
                kind,
                score,
                reason: comment,
                side,
                startLine,
                endLine,
              }))
            : [{ area, score, reason: excerpt(reason, 240) }];
        }),
    }),
  };
}

function digest(
  evidence: PullEvidence,
  changes: ChangeEvidence[],
  limit: number,
) {
  evidence.changes = [];
  evidence.partial = true;
  const { title, description } = evidence;
  // Leave room for findings even if nearly every metadata character expands
  // to a six-byte JSON escape.
  if (jsonBytes([title, description]) > 8_000) {
    evidence.title = excerpt(title, 128);
    evidence.description = excerpt(description, 720);
    if (title !== evidence.title || description !== evidence.description)
      evidence.coverage.metadataPartial = true;
  }
  const counts: NonNullable<Coverage["digest"]> = {
    bySeverity: {},
    omittedFileDetails: changes.length,
  };
  evidence.coverage.digest = counts;
  const tiers: Severity[] = [...riskLevelsAscending].reverse();
  tiers.push("unrated", "unavailable", "failed");
  const buckets = new Map<Severity, { row: DigestFinding; turn: number }[]>();
  const turns = new Map<string, number>();
  const files = changes.map((change) => ({
    path: change.path,
    row: digestRow(change),
  }));
  files.sort(
    (a, b) =>
      compare(a.path, b.path) ||
      compare(JSON.stringify(a.row), JSON.stringify(b.row)),
  );
  // Reserve a little of the digest for orientation: a handful of blockers
  // may not represent where most of a large change actually happened.
  const folders = new Map<
    string,
    { folder: string; files: number; example: DigestFinding }
  >();
  for (const { path, row } of files) {
    const segments = path.split(/[\\/]/u, 3);
    const folder =
      segments.length === 1 ? "(root)" : segments.slice(0, -1).join("/");
    const group = folders.get(folder);
    if (group) {
      group.files++;
      if (!group.example.summary && row.summary) group.example = row;
    } else folders.set(folder, { folder, files: 1, example: row });
    counts.bySeverity[row.severity] =
      (counts.bySeverity[row.severity] ?? 0) + 1;
    const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    const directory = slash < 0 ? "" : displayPath(path.slice(0, slash));
    const lane = JSON.stringify([
      row.severity,
      directory,
      row.findings?.[0]?.area,
    ]);
    const turn = turns.get(lane) ?? 0;
    turns.set(lane, turn + 1);
    const bucket = buckets.get(row.severity) ?? [];
    bucket.push({ row, turn });
    buckets.set(row.severity, bucket);
  }
  const ranked = tiers.flatMap((severity) => {
    const bucket = buckets.get(severity);
    // Stable sort interleaves directories/leading concerns, then full paths.
    return bucket ? [bucket.sort((a, b) => a.turn - b.turn)] : [];
  });
  const largest = [...folders.values()]
    .sort((a, b) => b.files - a.files || compare(a.folder, b.folder))
    .slice(0, 6);
  evidence.largestFolders = largest.map(({ folder, files }) => ({
    folder: displayPath(folder),
    files,
  }));
  const seriousFiles =
    (counts.bySeverity.risky ?? 0) + (counts.bySeverity.dangerous ?? 0);
  if (evidence.scope === "whole PR" && seriousFiles)
    counts.omittedSeriousFiles = seriousFiles;
  const append = appendWithinBudget(evidence, limit);
  const included = new Set<DigestFinding>();
  function include(row: DigestFinding) {
    if (!included.has(row) && append(row)) {
      included.add(row);
      counts.omittedFileDetails--;
      if (
        counts.omittedSeriousFiles &&
        (row.severity === "risky" || row.severity === "dangerous")
      )
        counts.omittedSeriousFiles--;
    }
  }
  // First give each observed severity a representative, then spend the
  // remaining space on the highest-risk files. Omitted counts only shrink.
  for (const bucket of ranked) include(bucket[0].row);
  for (const { example } of largest) include(example);
  for (const bucket of ranked)
    for (let i = 1; i < bucket.length; i++) include(bucket[i].row);
  if (!counts.omittedSeriousFiles) delete counts.omittedSeriousFiles;
  return evidence;
}

export function pullEvidence(
  details: PullDetails,
  changes: ChangeEvidence[],
  scope: PullEvidence["scope"],
  excludedFiles: number,
  highestFileScore: RiskScore | null,
  contextReserve: number,
  reviewedTip?: PullEvidence["reviewedTip"],
  commitMinimum?: PullEvidence["commitMinimum"],
) {
  const metadata = reviewMetadata(details);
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
    ...metadata,
    highestFileScore,
    ...(commitMinimum && { commitMinimum }),
    ...(reviewedTip && { reviewedTip }),
    reviewedChangedLines: changes.reduce(
      (total, change) =>
        total + ("patch" in change ? changedDiffLines(change.patch).length : 0),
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

type RatedFile = {
  path: string;
  review: Assessment;
  score: RiskScore;
  patch: string;
};

function strongestFile(changes: ChangeEvidence[]) {
  let best: RatedFile | undefined;
  for (const change of changes) {
    if (!("review" in change)) continue;
    const score = overallRiskScore(change.review.scores);
    if (
      score !== null &&
      (!best ||
        score > best.score ||
        (score === best.score && change.path < best.path))
    )
      best = {
        path: change.path,
        review: change.review,
        score,
        patch: change.patch,
      };
  }
  return best;
}

function minimumFinding(
  best?: RatedFile,
  checkedSources?: FindingCheck["related"],
): PullEvidence["commitMinimum"] {
  if (!best || (best.score !== 3 && best.score !== 4)) return;
  const areas = scorecardAreas(best.review.scores);
  const finding = best.review.findings.find((f) =>
    areas.some((a) => a.key === f.area && a.score === best.score),
  );
  if (!finding) return;
  const lines = findingLines(changedDiffLines(best.patch), finding);
  if (!lines.length) return;
  const rows = best.patch.split("\n");
  return {
    score: best.score,
    path: displayPath(best.path),
    finding,
    excerpt: excerpt(
      rows
        .slice(
          Math.max(0, lines[0].patchIndex - 2),
          lines[lines.length - 1].patchIndex + 3,
        )
        .join("\n"),
      768,
    ),
    ...(checkedSources?.length && {
      related: checkedSources.map((s) => ({
        path: displayPath(s.path),
        text: excerpt(s.text, 384),
        partial: s.partial || s.text.length > 384,
      })),
    }),
  };
}

function fileBasedFallback(
  { profile, scope }: PullEvidence,
  best: RatedFile | undefined,
): PullReport {
  const subject = scope === "commit" ? "commit" : "PR";
  if (!best) {
    const unknown = {
      score: null,
      reason: "No file in this scope has a rated assessment.",
    };
    return {
      level: "unrated",
      scores: Object.fromEntries(
        Object.keys(scorecards[profile]).map((key) => [key, unknown]),
      ) as RiskScores,
      summary: `There is not enough file evidence to rate this ${subject}.\n\nThe description alone does not establish the consequences of the change.`,
    };
  }
  let scores = best.review.scores;
  if (profile === "mixed") {
    // Different rubrics are not interchangeable. Report the strongest observed
    // file outcome; don't claim to have verified interactions across files.
    const unknown = {
      score: null,
      reason: "No supported combined assessment for this area.",
    };
    const strongestArea = scorecardAreas(scores).sort(
      (a, b) => (b.score ?? -1) - (a.score ?? -1) || b.weight - a.weight,
    )[0];
    const reason =
      strongestArea.score === best.score
        ? `File review: ${strongestArea.reason}`
        : `The strongest reviewed file is ${riskLevelFor(best.score)} overall across its assessed areas.`;
    scores = {
      outcome: { score: best.score, reason: excerpt(reason, 160) },
      alignment: unknown,
      protection: unknown,
      recovery: unknown,
    };
  }
  const path = excerpt(best.path.replace(/\s+/gu, " "), 80);
  return {
    level: overallRisk(scores),
    scores,
    summary: `The combined ${subject} assessment did not match the file evidence. This scorecard reflects the strongest reviewed file, ${path}.\n\nIts review reports: ${best.review.summary.replace(/\s+/gu, " ").trim()}`,
  };
}

export async function synthesisePull(
  details: PullDetails,
  changes: ChangeEvidence[],
  assess: (evidence: PullEvidence) => Promise<PullReport>,
  signal: AbortSignal,
  scope: PullEvidence["scope"] = "whole PR",
  excludedFiles = 0,
  tipReport?: PullReport,
  postChangeFiles?: ReadonlyMap<string, string>,
  checkedSources?: ReadonlyMap<string, FindingCheck["related"]>,
): Promise<PullReport> {
  signal.throwIfAborted();
  if (excludedFiles && !changes.length) {
    const unscored = {
      score: null,
      reason: "No listed file was eligible for review.",
    };
    return {
      level: "unrated",
      summary:
        "None of the listed files are eligible for review. Hodges skips images, data files and PDFs.\n\nNo model review was run or risk score assigned.",
      scores: {
        outcome: unscored,
        alignment: unscored,
        protection: unscored,
        recovery: unscored,
      },
      coverage: {
        listed: 0,
        reviewed: 0,
        excludedFiles,
        partialDiffs: 0,
        listTruncated: details.files.truncated,
      },
    };
  }
  // The PR and each parent-relative commit supply distinct sets of changes.
  // Take the ceiling from the complete set, not the sampled digest.
  const best = strongestFile(changes);
  const ceiling = best?.score ?? null;
  const tipScore = tipReport && overallRiskScore(tipReport.scores);
  const reviewedTip =
    tipReport && tipScore != null
      ? { score: tipScore, summary: excerpt(tipReport.summary, 600) }
      : undefined;
  const minimum =
    scope === "commit"
      ? minimumFinding(best, best && checkedSources?.get(best.path))
      : undefined;
  const context =
    scope === "whole PR" || minimum
      ? overviewContext(changes, postChangeFiles)
      : undefined;
  const evidence = pullEvidence(
    details,
    changes,
    scope,
    excludedFiles,
    ceiling,
    context?.reserve ?? 0,
    reviewedTip,
    minimum,
  );
  context?.attach(evidence, maxPullEvidenceBytes);
  try {
    const report = await assess(evidence);
    signal.throwIfAborted();
    return {
      ...supportedAggregate(report, ceiling, reviewedTip?.score, minimum),
      coverage: evidence.coverage,
    };
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof UnsupportedAggregateRating)) throw error;
    if (minimum) throw error;
    if (reviewedTip && best && best.score > reviewedTip.score) {
      return {
        level: "unrated",
        scores: Object.fromEntries(
          Object.keys(scorecards[evidence.profile]).map((key) => [
            key,
            {
              score: null,
              reason:
                "The commit assessment could not be reconciled with the reviewed PR tip.",
            },
          ]),
        ) as RiskScores,
        summary: `The commit-only assessment could not be reconciled with the ${riskLevelFor(reviewedTip.score)} rating of the reviewed PR tip. No separate commit rating is assigned.\n\nThe PR review reports: ${reviewedTip.summary.replace(/\s+/gu, " ")}`,
        ...(error.model && { model: error.model }),
        coverage: evidence.coverage,
      };
    }
    return {
      ...fileBasedFallback(evidence, best),
      ...(error.model && { model: error.model }),
      coverage: evidence.coverage,
    };
  }
}
