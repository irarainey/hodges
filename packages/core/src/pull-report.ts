import type { PullReport } from "./contracts";
import type { PullDetails } from "./pull-details";

export function reviewEvidence(details: PullDetails) {
  let partial =
    details.files.truncated ||
    details.commits.truncated ||
    details.files.items.length > 60 ||
    details.commits.items.length > 20;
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
    files: details.files.items.slice(0, 60).map((row) => ({
      path: clip(row.path, 200),
      status: clip(row.status, 40),
      previousPath: row.previousPath && clip(row.previousPath, 200),
    })),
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
