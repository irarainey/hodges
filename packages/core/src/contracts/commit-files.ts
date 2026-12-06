import type { PullDetails } from "../pulls/context";

export interface CommitFileList {
  paths: string[];
  mayBeIncomplete: boolean;
}

// Only a comparison against this commit's sole parent is also its own diff.
export function isCommitComparison(details: PullDetails, commit: string) {
  if (commit !== details.headCommit || details.files.truncated) return false;
  const parent = details.commits.items.find((c) => c.id === commit)?.soleParent;
  return !!parent && details.revision === JSON.stringify([commit, parent]);
}

export function filesFromPullComparison(
  details: PullDetails,
  commit: string,
): CommitFileList | undefined {
  if (isCommitComparison(details, commit))
    return {
      paths: details.files.items.map((file) => file.path),
      mayBeIncomplete: false,
    };
}

export function checkCommitFiles(value: unknown): CommitFileList {
  if (
    !value ||
    typeof value !== "object" ||
    !("paths" in value) ||
    !Array.isArray(value.paths) ||
    !value.paths.every(
      (path: unknown) => typeof path === "string" && path.length > 0,
    ) ||
    !("mayBeIncomplete" in value) ||
    typeof value.mayBeIncomplete !== "boolean"
  )
    throw new Error("Invalid commit file list.");
  return { paths: value.paths, mayBeIncomplete: value.mayBeIncomplete };
}
