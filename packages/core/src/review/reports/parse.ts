import type { FileReport, PullReport } from "../../contracts/reports";
import type { ReviewBudget } from "../../contracts/review-options";
import {
  changedDiffLines,
  findingLines,
  readChangedRange,
} from "../../diff/lines";
import type { PullDetails } from "../../pulls/context";
import { isSuggestedPullTitle } from "../../repository/create-pull";
import type { PullEvidence } from "../overview/evidence";
import { overviewReportSources } from "../overview/report-sources";
import {
  ReviewError,
  ReviewFormatError,
  reviewFormatDescriptions,
} from "./errors";
import {
  type FileFinding,
  readFinding,
  withinFileFindingLimit,
} from "./file-findings";
import { coversEveryInput, overviewReceiptSource } from "./input-coverage";
import { parseData } from "./json";
import { narrative, requireProse } from "./narrative";
import { overviewOpening } from "./overview-opening";
import {
  type FileReviewProfile,
  isRiskArea,
  overallRisk,
  overallRiskScore,
  type ReviewProfile,
  type RiskScore,
  readRiskScores,
  riskLevelFor,
  scorecards,
} from "./risk";

export function reviewMetadata<
  T extends Pick<PullDetails, "title" | "description">,
>(details: T) {
  let partial = false;
  function clip(text: string, limit: number) {
    if (text.length <= limit) return text;
    partial = true;
    return `${text.slice(0, limit)}…`;
  }
  return {
    title: clip(details.title, 256),
    description: clip(details.description, 3200),
    partial,
  };
}

export {
  ModelRetryDeferredError,
  ReviewError,
  ReviewFormatError,
} from "./errors";
export { parseData } from "./json";
export { narrative } from "./narrative";

export class ReviewTimeoutError extends ReviewError {
  override name = "TimeoutError";
  constructor(message = "The review timed out. Try the review again.") {
    super(message);
  }
}

export class UnsupportedAggregateRating extends ReviewFormatError {
  constructor(
    ceiling: RiskScore | null,
    readonly model?: string,
    tip = false,
  ) {
    super(
      tip && ceiling !== null
        ? `This is the reviewed PR tip. Reconcile the commit's parent-relative changes with the supplied ${riskLevelFor(ceiling)} final PR assessment. Correct unsupported claims and scores. Where evidence cannot be reconciled, set the area's score to null and give the reason.`
        : ceiling === null
          ? "No files in this scope are rated. For every area return an object with score set to null and a reason explaining the evidence gap."
          : `The combined score exceeds the strongest individual file rating (${riskLevelFor(ceiling)}). Reassess the consequences against this scope's file evidence. Revise unsupported claims in the summary and reasons, not just the numbers.`,
    );
  }
}

export function supportedAggregate(
  report: PullReport,
  ceiling: RiskScore | null,
  tipScore?: RiskScore,
  minimum?: PullEvidence["commitMinimum"],
) {
  const score = overallRiskScore(report.scores);
  if (minimum) {
    if (score !== null && score < minimum.score)
      throw new ReviewFormatError(
        "Test the supplied commitMinimum against the commit evidence. If confirmed, retain at least that severity. If it cannot be validated, leave the commit unscored and explain why; do not silently lower the rating.",
      );
    return { ...report, level: riskLevelFor(score) };
  }
  if (score !== null && tipScore !== undefined && score > tipScore)
    throw new UnsupportedAggregateRating(tipScore, report.model, true);
  if (score !== null && (ceiling === null || score > ceiling))
    throw new UnsupportedAggregateRating(ceiling, report.model);
  return { ...report, level: riskLevelFor(score) };
}

function summaryFields(
  data: Record<string, unknown>,
  budget: ReviewBudget,
  profile: ReviewProfile,
) {
  const fields =
    budget.scope === "file"
      ? ["summary", "scores", "findings"]
      : budget.scope === "whole PR"
        ? ["changeCount", "summary", "scores"]
        : ["summary", "scores"];
  if (
    Object.keys(data).length !== fields.length ||
    !fields.every((key) => Object.hasOwn(data, key))
  )
    throw new ReviewFormatError(
      `Return only ${fields.join(", ")}.`,
      Object.hasOwn(data, "scores") ? "invalid-fields" : "missing-scorecard",
    );
  const scores = readRiskScores(data.scores, profile, budget.reasonChars);
  if ("rule" in scores) {
    if (scores.rule === "score-reason-length")
      throw new ReviewFormatError(
        `Shorten only the ${scores.scoreArea} reason to one line of at most ${budget.reasonChars} characters including spaces. Keep the specific consequence or missing fact and leave the other fields unchanged.`,
        scores.rule,
        { scoreArea: scores.scoreArea },
      );
    throw new ReviewFormatError(
      `${scores.scoreArea ? `For ${scores.scoreArea}: ` : ""}${reviewFormatDescriptions[scores.rule]} Use every area in the ${profile} scorecard. ${
        budget.scope === "file"
          ? "Use the file template: 0 for OK; an object with score and reason for 1, 2 or null; 3 or 4 with a matching changed-line finding. Use scores:0 only for an all-OK file."
          : "Each area needs an object with score and reason, including scores of 0 (no added risk) or null (insufficient evidence)."
      } Reasons must be one line of at most ${budget.reasonChars} characters.`,
      scores.rule,
      { scoreArea: scores.scoreArea },
    );
  }
  if ("clarity" in scores) {
    for (const scoreArea of ["clarity", "completeness"] as const) {
      const { score } = scores[scoreArea];
      if (score !== null && score > 2)
        throw new ReviewFormatError(
          `Reassess ${scoreArea}. Document clarity and completeness score at most 2. Reassess the reader's task and revise the summary, reasons and any findings. Only use a serious safety score if the resulting guidance itself creates a concrete harmful outcome.`,
          "score-document-limit",
          { scoreArea },
        );
    }
  }
  for (const [area, { reason }] of Object.entries(scores))
    requireProse(reason, "score-reason", isRiskArea(area) ? area : undefined);
  return {
    summary: narrative(data.summary, budget),
    scores,
    level: overallRisk(scores),
  };
}

export function parseBlockSummary(
  content: string,
  budget: ReviewBudget,
  count: number,
) {
  const { summary, blockRefs } = parseData(content);
  const text = narrative(summary, budget);
  if (
    !coversEveryInput(blockRefs, count) ||
    blockRefs.length !== text.split("\n").filter(Boolean).length ||
    blockRefs.some((refs) => !refs.length)
  )
    throw new ReviewFormatError(
      "Link every nonblank summary line to its supporting block summaries and cover every input.",
      "missing-evidence",
    );
  return text;
}

export function parsePullReport(
  content: string,
  budget: ReviewBudget,
  profile: ReviewProfile = "code",
  evidence?: PullEvidence,
): PullReport {
  const { suggestedTitle, ...data } = parseData(content);
  if (
    suggestedTitle !== undefined &&
    (!evidence?.branchComparison || !isSuggestedPullTitle(suggestedTitle))
  )
    throw new ReviewFormatError(
      "Only branch overviews may include suggestedTitle: one plain-text line of at most 100 characters.",
      "invalid-fields",
    );
  const opening =
    budget.scope === "whole PR"
      ? overviewOpening(
          data.changeCount,
          data.summary,
          evidence?.expectedChangeCount,
        )
      : undefined;
  if (opening) data.summary = opening.summary;
  const metadata =
    budget.scope === "whole PR" && typeof data.changeCount === "number"
      ? {
          changeCount: data.changeCount,
          ...(suggestedTitle && { suggestedTitle }),
        }
      : {};
  const source = overviewReceiptSource(evidence);
  if (source) {
    const { outcomeRefs, sourceSteps, ...rest } = data;
    const fields = summaryFields(rest, budget, profile);
    const body = opening?.body ?? fields.summary;
    const refs =
      opening?.copiedLine && Array.isArray(outcomeRefs)
        ? outcomeRefs.slice(1)
        : outcomeRefs;
    if (
      !coversEveryInput(refs, source.inputs.length, (index) => {
        const row = source.inputs[index];
        return "review" in row || "summary" in row;
      }) ||
      refs.length !== body.split("\n").filter(Boolean).length
    )
      throw new ReviewFormatError(
        `Include outcomeRefs: one array per nonblank summary line, in order. Use zero-based positions in ${source.name}. Account for every completed review or grouped outcome. Cite related inputs together on the line explaining their shared change; only add prose if a high-level change is missing.`,
        "missing-evidence",
      );
    const sources = overviewReportSources(
      body,
      refs,
      source,
      evidence?.revision,
      sourceSteps,
    );
    return { ...fields, ...metadata, ...(sources && { sources }) };
  }
  const minimum = evidence?.commitMinimum;
  if (!minimum) return { ...summaryFields(data, budget, profile), ...metadata };
  const { checkedPaths, escalation, ...rest } = data;
  const fields = summaryFields(rest, budget, profile);
  const reviewed = new Set(
    evidence.changes
      .filter((c) => "review" in c || "summary" in c)
      .map((c) => c.path),
  );
  const available = new Set([
    minimum.path,
    ...reviewed,
    ...(minimum.related ?? []).map((f) => f.path),
  ]);
  if (
    !Array.isArray(checkedPaths) ||
    checkedPaths.length > 4 ||
    !checkedPaths.includes(minimum.path) ||
    !checkedPaths.every((p) => typeof p === "string" && available.has(p))
  )
    throw new ReviewFormatError(
      "In checkedPaths name the minimum finding's file and only supplied paths actually used to check it.",
    );
  if (minimum.score === 3 && fields.level === "dangerous") {
    if (
      !escalation ||
      typeof escalation !== "object" ||
      !("path" in escalation) ||
      escalation.path === minimum.path ||
      !checkedPaths.includes(escalation.path) ||
      !("line" in escalation) ||
      typeof escalation.line !== "string" ||
      !/^[+-][1-9]\d*$/u.test(escalation.line)
    )
      throw new ReviewFormatError(
        "Escalation to Dangerous needs the other changed file's path and signed source line, and an explanation of how it causes the additional harm.",
      );
    const side = escalation.line[0] === "+" ? "after" : "before";
    const line = Number(escalation.line.slice(1));
    const other = evidence.changes.find((c) => c.path === escalation.path);
    const anchored =
      other &&
      ("patch" in other
        ? changedDiffLines(other.patch).some(
            (r) => r.side === side && r.line === line,
          )
        : "findings" in other &&
          other.findings?.some(
            (f) =>
              f.side === side &&
              f.startLine !== undefined &&
              f.endLine !== undefined &&
              f.startLine <= line &&
              line <= f.endLine,
          ));
    if (!anchored)
      throw new ReviewFormatError(
        "The cited escalation line is not a changed line shown in that other file's patch or digest findings. Do not infer severe harm from an unavailable change.",
      );
  } else if (escalation !== undefined)
    throw new ReviewFormatError(
      "Omit escalation unless raising a Risky minimum to Dangerous.",
    );
  return fields;
}

export function parseFileReport(
  content: string,
  budget: ReviewBudget,
  patch: string,
  profile: FileReviewProfile = "code",
): FileReport {
  const { sourceLine, ...data } = parseData(content);
  const areas = scorecards[profile];
  if (!Array.isArray(data.findings) || !withinFileFindingLimit(data.findings)) {
    throw new ReviewFormatError(
      "Return at most three distinct findings, or one per area if four different areas have serious findings.",
      "invalid-finding",
    );
  }
  const findings: FileFinding[] = [];
  const range = readChangedRange(sourceLine);
  const changed = data.findings.length || range ? changedDiffLines(patch) : [];
  for (const value of data.findings) {
    const finding = readFinding(value, areas);
    if (!finding)
      throw new ReviewFormatError(
        `Each finding needs area, kind, line and one explanation of at most ${budget.reasonChars} characters. For a faulty replacement use its added line (e.g. "+15") and comment. For a genuine loss use the removed line (e.g. "-18:19") and removal, explaining what now fails without it. Omit a finding about a problem the edit removed; revise its score too.`,
        "invalid-finding",
      );
    requireProse(finding.comment, "finding-comment");
    if (!findingLines(changed, finding).length)
      throw new ReviewFormatError(
        "Use the hunk header to locate changed lines on the added or removed side of one hunk. Omit the finding rather than guessing its location.",
        "invalid-finding",
      );
    if (
      !findings.some(
        (f) =>
          f.side === finding.side &&
          f.startLine === finding.startLine &&
          f.endLine === finding.endLine &&
          f.comment === finding.comment,
      )
    )
      findings.push(finding);
  }
  const ok = {
    score: 0,
    reason: "No added risk identified in the visible change.",
  };
  if (data.scores === 0)
    data.scores = Object.fromEntries(Object.keys(areas).map((key) => [key, 0]));
  if (
    data.scores &&
    typeof data.scores === "object" &&
    !Array.isArray(data.scores)
  )
    data.scores = Object.fromEntries(
      Object.entries(data.scores).map(([area, value]) => {
        if (!Object.hasOwn(areas, area) || !isRiskArea(area))
          throw new ReviewFormatError(
            `Use only the areas of the ${profile} scorecard.`,
            "scorecard-extra-area",
          );
        const note = findings.find((f) => f.area === area);
        if (value === 3 || value === 4) {
          if (note) return [area, { score: value, reason: note.comment }];
          throw new ReviewFormatError(
            `Score ${value} in ${area} needs a finding on its changed line. Do not guess a line or consequence.`,
            "score-finding-mismatch",
            { scoreArea: area },
          );
        }
        if (
          note ||
          (value &&
            typeof value === "object" &&
            "score" in value &&
            (value.score === 3 || value.score === 4))
        )
          throw new ReviewFormatError(
            "For a serious file issue use the number 3 or 4 and a matching changed-line finding, not a separate reason.",
            "score-finding-mismatch",
            { scoreArea: area },
          );
        return [area, value === 0 ? ok : value];
      }),
    );
  const fields = summaryFields(data, budget, profile);
  return {
    ...fields,
    findings,
    ...(typeof sourceLine === "string" &&
      range &&
      findingLines(changed, range).length > 0 && { sourceLine }),
  };
}
