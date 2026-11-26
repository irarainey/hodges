import type { FileReport, PullReport, ReviewBudget } from "./contracts";
import { changedDiffLines, findingLines } from "./diff-lines";
import {
  type FileFinding,
  maxFileFindings,
  readFinding,
} from "./file-findings";
import type { PullDetails } from "./pull-details";
import {
  documentAreaLabels,
  isRiskScores,
  overallRisk,
  type ReviewProfile,
  riskAreaLabels,
} from "./risk";

export function reviewMetadata(details: PullDetails) {
  let partial = details.commits.truncated || details.commits.items.length > 20;
  function clip(text: string, limit: number) {
    if (text.length <= limit) return text;
    partial = true;
    return `${text.slice(0, limit)}…`;
  }
  return {
    title: clip(details.title, 256),
    description: clip(details.description, 3200),
    commits: details.commits.items
      .slice(0, 20)
      .map((row) => clip(row.message, 240)),
    partial,
  };
}

export class ReviewFormatError extends Error {
  constructor(readonly correction: string) {
    super(
      "The model returned a review Hodges couldn’t read. Try the review again.",
    );
  }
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

function paragraph(
  value: unknown,
  field: "summary" | "rationale",
  budget: ReviewBudget,
) {
  const { max, chars } = budget[field];
  const text = typeof value === "string" ? value.trim() : "";
  if (
    !text ||
    text.length > chars ||
    text.split(/\s+/u, max + 1).length > max ||
    /[\r\n]|^(?:#{1,6}\s|[-+*]\s|\d+[.)]\s|>|```|~~~)/u.test(text)
  )
    throw new ReviewFormatError(
      `The ${budget.length} review's ${field} must be one nonempty paragraph of at most ${max} words (${chars} characters maximum).`,
    );
  return text;
}

function summaryFields(
  data: Record<string, unknown>,
  budget: ReviewBudget,
  profile: ReviewProfile,
  third: "findings" | "rationale",
) {
  if (Object.keys(data).length !== 3 || !(third in data))
    throw new ReviewFormatError(`Return only summary, scores and ${third}.`);
  const scores = data.scores;
  if (
    !isRiskScores(scores, profile) ||
    Object.values(scores).some(
      ({ reason }) => reason.length > budget.reasonChars,
    )
  ) {
    throw new ReviewFormatError(
      `Use every area in the ${profile} template and its specified score format. Reasons must be one line of at most ${budget.reasonChars} characters. Use 0 for no added risk and null for insufficient evidence.`,
    );
  }
  return {
    summary: paragraph(data.summary, "summary", budget),
    scores,
    level: overallRisk(scores),
  };
}

export function parsePullReport(
  content: string,
  budget: ReviewBudget,
  profile: ReviewProfile = "code",
): PullReport {
  const data = parseData(content);
  return {
    ...summaryFields(data, budget, profile, "rationale"),
    rationale: paragraph(data.rationale, "rationale", budget),
  };
}

export function parseFileReport(
  content: string,
  budget: ReviewBudget,
  patch: string,
  profile: ReviewProfile = "code",
): FileReport {
  const data = parseData(content);
  const areas = profile === "document" ? documentAreaLabels : riskAreaLabels;
  if (!Array.isArray(data.findings) || data.findings.length > maxFileFindings) {
    throw new ReviewFormatError(
      `Return findings: [] or at most ${maxFileFindings} distinct serious findings.`,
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
    if (!findingLines(changed, finding).length)
      throw new ReviewFormatError(
        "Anchor each finding to numbered changed lines on the indicated side in a single hunk. Omit the finding rather than guessing its location.",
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
  const fields = summaryFields(data, budget, profile, "findings");
  return { ...fields, findings };
}
