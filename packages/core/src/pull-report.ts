import type { PullReport, ReviewBudget } from "./contracts";
import type { PullDetails } from "./pull-details";
import { isRiskScores, overallRisk } from "./risk";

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

export function parsePullReport(
  content: string,
  budget: ReviewBudget,
): PullReport {
  let data: unknown;
  try {
    data = JSON.parse(
      content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1"),
    );
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new ReviewFormatError("The model did not return a JSON review.");
  }
  if (
    !data ||
    typeof data !== "object" ||
    !("summary" in data) ||
    typeof data.summary !== "string" ||
    !("rationale" in data) ||
    typeof data.rationale !== "string" ||
    Object.keys(data).length !== 3 ||
    !("scores" in data) ||
    !isRiskScores(data.scores)
  ) {
    throw new ReviewFormatError(
      "Return only summary, scores and rationale. Each area in the template needs a score (0, 1, 2, 3, 4 or null) and a nonempty one-line reason of at most 240 characters. Use 0 for no added risk and null for insufficient evidence. Do not return an overall level.",
    );
  }
  function paragraph(value: string, field: "summary" | "rationale") {
    const { max, chars } = budget[field];
    const text = value.trim();
    const count = text ? text.split(/\s+/u, max + 1).length : 0;
    if (
      !text ||
      count > max ||
      text.length > chars ||
      /[\r\n]|^(?:#{1,6}\s|[-+*]\s|\d+[.)]\s|>|```|~~~)/u.test(text)
    )
      throw new ReviewFormatError(
        `The ${budget.length} review's ${field} must be one nonempty paragraph of at most ${max} words (${chars} characters maximum).`,
      );
    return text;
  }
  return {
    summary: paragraph(data.summary, "summary"),
    scores: data.scores,
    level: overallRisk(data.scores),
    rationale: paragraph(data.rationale, "rationale"),
  };
}
