import { RepositoryError } from "../repository/errors";

// Accept literal branch names, not revision expressions or refspecs.
export function branchName(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 1024 ||
    value === "@" ||
    value === "HEAD" ||
    value.startsWith("-") ||
    value.endsWith(".") ||
    value.includes("..") ||
    value.includes("@{") ||
    value.includes("[") ||
    /[ ~^:?*\\\p{Cc}\p{Cs}]/u.test(value) ||
    value
      .split("/")
      .some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
  )
    throw new RepositoryError("Invalid branch name.");
  return value;
}
