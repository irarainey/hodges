import { RepositoryError } from "../repository/errors";
import { riskLevelLabels } from "../review/reports/risk";

export const riskFilterOptions = [
  ...Object.values(riskLevelLabels),
  "Not reviewed",
  "Partially reviewed",
] as const;
export type PullFilterTag =
  | { field: "author" | "title"; value: string }
  | { field: "number"; value: number }
  | { field: "risk"; value: (typeof riskFilterOptions)[number] }
  | { field: "approval"; value: "Approved" | "Unapproved" }
  | { field: "state"; value: "Draft" | "Not draft" };

export function readPullFilters(tags: unknown): PullFilterTag[] {
  if (!Array.isArray(tags) || tags.length > 64)
    throw new RepositoryError("Use at most 64 filters per repository.");
  return tags.map((tag: unknown): PullFilterTag => {
    if (
      tag &&
      typeof tag === "object" &&
      "field" in tag &&
      "value" in tag &&
      Object.keys(tag).length === 2
    ) {
      const { field, value } = tag;
      if (field === "risk") {
        const option = riskFilterOptions.find((label) => label === value);
        if (option) return { field, value: option };
      }
      if (field === "author" || field === "title") {
        if (typeof value !== "string" || !value.trim() || value.length > 1024)
          throw new RepositoryError(
            "Filter text must be between 1 and 1024 characters.",
          );
        return { field, value };
      }
      if (
        field === "number" &&
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value > 0
      )
        return { field, value };
      if (
        field === "approval" &&
        (value === "Approved" || value === "Unapproved")
      )
        return { field, value };
      if (field === "state" && (value === "Draft" || value === "Not draft"))
        return { field, value };
    }
    throw new RepositoryError("Invalid workspace preferences.");
  });
}
