import type { PullReport, ReviewBudget } from "./contracts";
import type { PullDetails } from "./pull-details";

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

export class ReviewFormatError extends Error {}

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
    !("level" in data) ||
    (data.level !== "low" && data.level !== "risky" && data.level !== "unrated")
  ) {
    throw new ReviewFormatError(
      "The model did not return the required summary, risk level and rationale.",
    );
  }
  function paragraph(value: string, field: "summary" | "rationale") {
    const { min, max, chars } = budget[field];
    const text = value.trim();
    const count = text ? text.split(/\s+/u, max + 1).length : 0;
    if (
      count < min ||
      count > max ||
      text.length > chars ||
      /[\r\n]|^(?:#{1,6}\s|[-+*]\s|\d+[.)]\s|>|```|~~~)/u.test(text)
    )
      throw new ReviewFormatError(
        `The ${budget.length} review's ${field} must be one paragraph of ${min} to ${max} words (at most ${chars} characters).`,
      );
    return text;
  }
  return {
    summary: paragraph(data.summary, "summary"),
    level: data.level,
    rationale: paragraph(data.rationale, "rationale"),
  };
}
