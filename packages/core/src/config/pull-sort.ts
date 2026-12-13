import { RepositoryError } from "../repository/errors";

export interface PullSort {
  field: "age" | "updated" | "risk" | "author" | "approvals";
  direction: "ascending" | "descending";
}

export const defaultPullSort = {
  field: "age",
  direction: "ascending",
} as const satisfies PullSort;

export function readPullSort(value: unknown): PullSort {
  if (
    value &&
    typeof value === "object" &&
    "field" in value &&
    "direction" in value &&
    Object.keys(value).length === 2
  ) {
    const { field, direction } = value;
    if (
      (field === "age" ||
        field === "updated" ||
        field === "risk" ||
        field === "author" ||
        field === "approvals") &&
      (direction === "ascending" || direction === "descending")
    )
      return { field, direction };
  }
  throw new RepositoryError("Invalid workspace preferences.");
}
