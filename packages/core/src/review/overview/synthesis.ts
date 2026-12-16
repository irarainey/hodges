import type { PullReport } from "../../contracts/reports";
import { changedDiffLines, findingLines } from "../../diff/lines";
import type { FindingCheck } from "../../diff/patch";
import { recordHandledException } from "../../observability/host-diagnostics";
import { timeOverviewPhase } from "../../observability/review-metrics";
import type { PullDetails } from "../../pulls/context";
import { strictOverviewRatingThreshold } from "../reports/input-coverage";
import {
  supportedAggregate,
  UnsupportedAggregateRating,
} from "../reports/parse";
import {
  overallRisk,
  overallRiskScore,
  type RiskScore,
  type RiskScores,
  riskLevelFor,
  scorecardAreas,
  scorecards,
} from "../reports/risk";
import {
  type Assessment,
  type ChangeEvidence,
  maxPullEvidenceBytes,
  type PullEvidence,
  pullEvidence,
} from "./evidence";
import { displayPath, excerpt, jsonBytes } from "./evidence-digest";
import { coverOverview, type OverviewGrouping } from "./groups";
import { linkMatchingFiles } from "./moves";
import { resolveSourceLocations } from "./report-sources";
import { overviewContext } from "./source-context";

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
  { profile, scope, branchComparison }: PullEvidence,
  best: RatedFile | undefined,
): PullReport {
  const subject = branchComparison
    ? "branch"
    : scope === "commit"
      ? "commit"
      : "PR";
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
    summary: `The combined ${subject} assessment did not match the file evidence. The scorecard and explanation below are from the strongest reviewed file, ${path}.\n\n${best.review.summary}`,
  };
}

export async function synthesisePull(
  details: PullDetails,
  changes: ChangeEvidence[],
  assess: (evidence: PullEvidence) => Promise<PullReport>,
  signal: AbortSignal,
  scope: PullEvidence["scope"] | "branch" = "whole PR",
  excludedFiles = 0,
  tipReport?: PullReport,
  postChangeFiles?: ReadonlyMap<string, string>,
  checkedSources?: ReadonlyMap<string, FindingCheck["related"]>,
  checkedContext?: string,
  grouping?: OverviewGrouping,
  expectedChangeCount?: number,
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
    scope !== "commit" || minimum
      ? overviewContext(changes, postChangeFiles)
      : undefined;
  const overviewChanges =
    scope === "commit" ? changes : linkMatchingFiles(changes);
  const evidence = pullEvidence(
    details,
    overviewChanges,
    scope === "branch" ? "whole PR" : scope,
    excludedFiles,
    ceiling,
    context?.reserve ?? 0,
    reviewedTip,
    minimum,
    scope === "branch"
      ? { branchComparison: true, partial: false }
      : checkedContext
        ? { checkedContext, partial: false }
        : undefined,
    expectedChangeCount,
  );
  await timeOverviewPhase("overviewGroupMs", () =>
    coverOverview(
      evidence,
      overviewChanges,
      maxPullEvidenceBytes - (context?.reserve ?? 0),
      signal,
      grouping,
    ),
  );
  signal.throwIfAborted();
  context?.attach(
    evidence,
    scope !== "commit"
      ? Math.min(maxPullEvidenceBytes, jsonBytes(evidence) + context.reserve)
      : maxPullEvidenceBytes,
  );
  try {
    const report = await timeOverviewPhase("overviewWriteMs", () =>
      assess(evidence),
    );
    signal.throwIfAborted();
    return {
      ...supportedAggregate(report, ceiling, reviewedTip?.score, minimum),
      ...(report.sources &&
        report.sources.revision === details.revision && {
          sources: resolveSourceLocations(report.sources, changes),
        }),
      coverage: evidence.coverage,
    };
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof UnsupportedAggregateRating)) throw error;
    if (
      minimum ||
      (evidence.scope === "whole PR" &&
        (evidence.groupOutcomes ||
          evidence.coverage.reviewed >= strictOverviewRatingThreshold)) ||
      evidence.expectedChangeCount !== undefined
    )
      throw error;
    recordHandledException("overview-rating", error);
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
        summary: `The commit-only assessment could not be reconciled with the ${riskLevelFor(reviewedTip.score)} rating of the reviewed PR tip. No separate commit rating is assigned. The explanation below is from the PR review.\n\n${reviewedTip.summary}`,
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

export {
  type ChangeEvidence,
  maxPullEvidenceBytes,
  type PullEvidence,
  pullEvidence,
} from "./evidence";
