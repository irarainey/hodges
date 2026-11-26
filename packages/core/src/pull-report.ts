import type { PullReport } from "./contracts";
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

export function parsePullReport(content: string): PullReport {
  const data: unknown = JSON.parse(
    content.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, "$1"),
  );
  if (
    !data ||
    typeof data !== "object" ||
    !("summary" in data) ||
    typeof data.summary !== "string" ||
    !data.summary.trim() ||
    data.summary.length > 2000 ||
    !("rationale" in data) ||
    typeof data.rationale !== "string" ||
    !data.rationale.trim() ||
    data.rationale.length > 1600 ||
    !("level" in data) ||
    (data.level !== "low" && data.level !== "risky" && data.level !== "unrated")
  ) {
    throw new Error("Invalid model assessment.");
  }
  return {
    summary: data.summary.trim(),
    level: data.level,
    rationale: data.rationale.trim(),
  };
}
