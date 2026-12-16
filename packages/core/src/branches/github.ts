import { displayPatchChars } from "../diff/preview";
import { commitTime } from "../pulls/commit-time";
import { isRecord } from "../pulls/context";
import { githubFile } from "../pulls/github-files";
import { isGitObjectId } from "../repository/object-id";
import { invalid } from "./errors";
import { branchPatches, verifiedBranchRename } from "./patches";
import type { BranchReader } from "./refs";

export async function githubComparison(
  reader: BranchReader,
  base: string,
  head: string,
  selected?: string,
) {
  // GitHub compares from the common ancestor, not directly between tip trees.
  // Use only verified commit IDs so neither a moving ref nor a same-named tag can change the diff.
  const { data } = await reader.get(
    `/compare/${base}...${head}?per_page=100&page=1`,
  );
  if (
    !isRecord(data) ||
    !isRecord(data.base_commit) ||
    data.base_commit.sha !== base ||
    !isRecord(data.merge_base_commit) ||
    !isGitObjectId(data.merge_base_commit.sha) ||
    !Array.isArray(data.commits) ||
    !Array.isArray(data.files) ||
    data.files.length > 300 ||
    data.commits.length > 100 ||
    typeof data.total_commits !== "number" ||
    !Number.isSafeInteger(data.total_commits) ||
    data.total_commits < 0 ||
    data.commits.length !== Math.min(data.total_commits, 100)
  )
    return invalid();
  const mergeBase = data.merge_base_commit.sha.toLowerCase();
  const commits = data.commits.map((row) => {
    if (
      !isRecord(row) ||
      !isGitObjectId(row.sha) ||
      !isRecord(row.commit) ||
      typeof row.commit.message !== "string"
    )
      return invalid();
    return {
      id: row.sha,
      message: row.commit.message.split("\n", 1)[0].slice(0, 1024),
      committedAt: commitTime(row.commit),
    };
  });
  if (
    (data.total_commits === 0 &&
      (mergeBase !== head || data.files.length !== 0)) ||
    (data.total_commits > 0 &&
      data.total_commits === commits.length &&
      commits.at(-1)?.id !== head)
  )
    return invalid();
  const patches = branchPatches(selected);
  const files = [];
  for (const value of data.files) {
    if (
      !isRecord(value) ||
      typeof value.filename !== "string" ||
      typeof value.status !== "string"
    )
      return invalid();
    const { file, row } = githubFile(
      value,
      1,
      patches.wanted(value.filename) ? displayPatchChars : undefined,
    );
    const patch =
      !value.patch && !patches.full && patches.wanted(file.path)
        ? await verifiedBranchRename(reader, file, mergeBase, head, row)
        : value.patch;
    files.push(patches.take(file, patch, !!row.providerPartial, row.patchId));
  }
  return {
    mergeBase,
    files: { items: files, truncated: files.length === 300 },
    commits: { items: commits, truncated: commits.length < data.total_commits },
  };
}
