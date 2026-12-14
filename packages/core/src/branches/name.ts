import { RepositoryError } from "../repository/errors";

// Accept literal branch names, not revision expressions or refspecs.
export function isBranchName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1024 &&
    value !== "@" &&
    value !== "HEAD" &&
    !value.startsWith("-") &&
    !value.endsWith(".") &&
    !value.includes("..") &&
    !value.includes("@{") &&
    !value.includes("[") &&
    !/[ ~^:?*\\\p{Cc}\p{Cs}]/u.test(value) &&
    value
      .split("/")
      .every((part) => part && !part.startsWith(".") && !part.endsWith(".lock"))
  );
}

export function branchName(value: unknown): string {
  if (!isBranchName(value)) throw new RepositoryError("Invalid branch name.");
  return value;
}
