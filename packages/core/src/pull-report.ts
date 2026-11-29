import {
  type FileReport,
  isReviewNarrative,
  type PullReport,
  type ReviewBudget,
} from "./contracts";
import { changedDiffLines, findingLines } from "./diff-lines";
import {
  type FileFinding,
  readFinding,
  withinFileFindingLimit,
} from "./file-findings";
import type { PullDetails } from "./pull-details";
import { isReviewProse } from "./review-prose";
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

/** Review failures with a safe, actionable message for either host. */
export class ReviewError extends Error {}

export class ReviewFormatError extends ReviewError {
  constructor(readonly correction: string) {
    super(
      "The model returned a review Hodges couldn’t read. Try the review again.",
    );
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
) {
  const score = overallRiskScore(report.scores);
  if (score !== null && tipScore !== undefined && score > tipScore)
    throw new UnsupportedAggregateRating(tipScore, report.model, true);
  if (score !== null && (ceiling === null || score > ceiling))
    throw new UnsupportedAggregateRating(ceiling, report.model);
  return { ...report, level: riskLevelFor(score) };
}

function parseData(content: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(
      content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1"),
    );
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new ReviewFormatError("The model did not return a JSON review.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data))
    throw new ReviewFormatError("Return one JSON object.");
  return { ...data };
}

function narrative(value: unknown, budget: ReviewBudget) {
  const { max, chars } = budget.summary;
  const text =
    typeof value === "string" ? value.trim().replaceAll("\r\n", "\n") : "";
  requireProse(text);
  if (
    !isReviewNarrative(text) ||
    text.length > chars ||
    text.split(/\s+/u, max + 1).length > max
  )
    throw new ReviewFormatError(
      `Return summary as two plain paragraphs separated by a blank line (\\n\\n in JSON), with at most ${max} words (${chars} characters) in total. Don't use headings or lists.`,
    );
  return text;
}

function requireProse(text: string) {
  if (!isReviewProse(text))
    throw new ReviewFormatError(
      "Explain the change in prose, not code, patches or commands.",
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
      : ["summary", "scores"];
  if (
    Object.keys(data).length !== fields.length ||
    !fields.every((key) => Object.hasOwn(data, key))
  )
    throw new ReviewFormatError(`Return only ${fields.join(", ")}.`);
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
    );
  }
  for (const { reason } of Object.values(scores)) requireProse(reason);
  return {
    summary: narrative(data.summary, budget),
    scores,
    level: overallRisk(scores),
  };
}

export function parsePullReport(
  content: string,
  budget: ReviewBudget,
  profile: ReviewProfile = "code",
): PullReport {
  return summaryFields(parseData(content), budget, profile);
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
    );
  }
  const findings: FileFinding[] = [];
  const changed = data.findings.length ? changedDiffLines(patch) : [];
  for (const value of data.findings) {
    const finding = readFinding(value, areas);
    if (!finding)
      throw new ReviewFormatError(
        `Each finding needs area, kind, line (e.g. "+15" or "-18:19") and a comment of at most ${budget.reasonChars} characters. Use [] for no serious issues.`,
      );
    requireProse(finding.comment);
    if (!findingLines(changed, finding).length)
      throw new ReviewFormatError(
        "Use the hunk header to locate changed lines on the added or removed side of one hunk. Omit the finding rather than guessing its location.",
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
