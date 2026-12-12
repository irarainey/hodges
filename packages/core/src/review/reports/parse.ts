import {
  type FileReport,
  isReviewNarrative,
  type PullReport,
  withoutReviewBullets,
} from "../../contracts/reports";
import type { ReviewBudget } from "../../contracts/review-options";
import { changedDiffLines, findingLines } from "../../diff/lines";
import type { PullDetails } from "../../pulls/context";
import type { PullEvidence } from "../overview/evidence";
import { readWalkthrough } from "../overview/walkthrough";
import { ReviewError, ReviewFormatError } from "./errors";
import {
  type FileFinding,
  readFinding,
  withinFileFindingLimit,
} from "./file-findings";
import { coversEveryInput, overviewReceiptSource } from "./input-coverage";
import { parseData } from "./json";
import { overviewOpening } from "./overview-opening";
import { isReviewProse } from "./prose";
import {
  type FileReviewProfile,
  isRiskScores,
  overallRisk,
  overallRiskScore,
  type ReviewProfile,
  type RiskScore,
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

export function narrative(value: unknown, budget: ReviewBudget) {
  const { max, chars } = budget.summary;
  const text =
    typeof value === "string"
      ? value
          .replaceAll("\r\n", "\n")
          .replace(/^(?:[ \t]*\n)+/u, "")
          .trimEnd()
      : "";
  const prose = withoutReviewBullets(
    budget.scope === "whole PR" ? text.replace(/^### /gm, "") : text,
  );
  requireProse(prose);
  if (
    !isReviewNarrative(text, budget.scope) ||
    text.length > chars ||
    prose.split(/\s+/u, max + 1).length > max
  )
    throw new ReviewFormatError(
      `Use plain paragraphs or '- ' bullets for features. ${budget.scope === "whole PR" ? "For distinct topics, use two or more descriptive '### ' subheadings, each followed by its explanation. For multiple changes, start directly with the breakdown; for one change, open with a plain paragraph." : "Do not use headings."} For related changes beneath a feature bullet, indent child bullets by exactly two spaces; do not nest further. Keep the summary within ${max} words (${chars} characters) in total.`,
      "invalid-summary",
    );
  return text;
}

function requireProse(text: string) {
  if (!isReviewProse(text))
    throw new ReviewFormatError(
      "Explain the change in prose, not code, patches or commands.",
      "invalid-summary",
    );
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
  const scores = data.scores;
  if (
    !isRiskScores(scores, profile) ||
    Object.values(scores).some(
      ({ reason }) => reason.length > budget.reasonChars,
    )
  ) {
    throw new ReviewFormatError(
      `Use every area in the ${profile} scorecard. ${
        budget.scope === "file"
          ? "Use the file template: 0 for OK; an object with score and reason for 1, 2 or null; 3 or 4 with a matching changed-line finding. Use scores:0 only for an all-OK file."
          : "Each area needs an object with score and reason, including scores of 0 (no added risk) or null (insufficient evidence)."
      } Reasons must be one line of at most ${budget.reasonChars} characters.`,
      "invalid-scorecard",
    );
  }
  if (
    "clarity" in scores &&
    [scores.clarity, scores.completeness].some(
      ({ score }) => score !== null && score > 2,
    )
  )
    throw new ReviewFormatError(
      "Document clarity and completeness score at most 2. Reassess the reader's task and revise the summary, reasons and any findings. Only use a serious safety score if the resulting guidance itself creates a concrete harmful outcome.",
      "invalid-scorecard",
    );
  for (const { reason } of Object.values(scores)) requireProse(reason);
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
  const data = parseData(content);
  const opening =
    budget.scope === "whole PR"
      ? overviewOpening(data.changeCount, data.summary)
      : undefined;
  if (opening) data.summary = opening.summary;
  const walkthrough = data.walkthrough;
  if (evidence?.scope === "whole PR") delete data.walkthrough;
  const withWalkthrough = (report: PullReport) => {
    const trace =
      evidence?.scope === "whole PR" &&
      readWalkthrough(walkthrough, evidence, opening?.source ?? report.summary);
    if (trace && opening?.addedLines)
      for (const step of trace.steps)
        if (step.summaryLine !== undefined)
          step.summaryLine += opening.addedLines;
    return trace ? { ...report, walkthrough: trace } : report;
  };
  const source = overviewReceiptSource(evidence);
  if (source) {
    const { outcomeRefs, ...rest } = data;
    const fields = summaryFields(rest, budget, profile);
    if (
      !coversEveryInput(outcomeRefs, source.inputs.length, (index) => {
        const row = source.inputs[index];
        return "review" in row || "summary" in row;
      }) ||
      outcomeRefs.length !==
        (opening?.source ?? fields.summary).split("\n").filter(Boolean).length
    )
      throw new ReviewFormatError(
        `Include outcomeRefs: one array per nonblank summary line, in order. Use zero-based positions in ${source.name}. Account for every completed review or grouped outcome. Cite related inputs together on the line explaining their shared change; only add prose if a high-level change is missing.`,
        "missing-evidence",
      );
    return withWalkthrough(fields);
  }
  const minimum = evidence?.commitMinimum;
  if (!minimum) return withWalkthrough(summaryFields(data, budget, profile));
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
  const data = parseData(content);
  const areas = scorecards[profile];
  if (!Array.isArray(data.findings) || !withinFileFindingLimit(data.findings)) {
    throw new ReviewFormatError(
      "Return at most three distinct findings, or one per area if four different areas have serious findings.",
      "invalid-finding",
    );
  }
  const findings: FileFinding[] = [];
  const changed = data.findings.length ? changedDiffLines(patch) : [];
  for (const value of data.findings) {
    const finding = readFinding(value, areas);
    if (!finding)
      throw new ReviewFormatError(
        `Each finding needs area, kind, line and one explanation of at most ${budget.reasonChars} characters. For a faulty replacement use its added line (e.g. "+15") and comment. For a genuine loss use the removed line (e.g. "-18:19") and removal, explaining what now fails without it. Omit a finding about a problem the edit removed; revise its score too.`,
        "invalid-finding",
      );
    requireProse(finding.comment);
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
        const note = findings.find((f) => f.area === area);
        if (value === 3 || value === 4) {
          if (note) return [area, { score: value, reason: note.comment }];
          throw new ReviewFormatError(
            `Score ${value} in ${area} needs a finding on its changed line. Do not guess a line or consequence.`,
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
          );
        return [area, value === 0 ? ok : value];
      }),
    );
  const fields = summaryFields(data, budget, profile);
  return { ...fields, findings };
}
