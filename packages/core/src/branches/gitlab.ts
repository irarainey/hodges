import { displayPatchChars } from "../diff/preview";
import { isRecord } from "../pulls/context";
import { gitlabFile } from "../pulls/gitlab-diffs";
import { isGitObjectId } from "../repository/object-id";
import { invalid } from "./errors";
import { branchPatches } from "./patches";
import type { BranchReader } from "./refs";

export async function gitlabComparison(
  reader: BranchReader,
  base: string,
  head: string,
) {
  const { data: ancestor } = await reader.get(
    `/repository/merge_base?refs[]=${base}&refs[]=${head}`,
  );
  if (!isRecord(ancestor) || !isGitObjectId(ancestor.id)) return invalid();
  const mergeBase = ancestor.id.toLowerCase();
  if (mergeBase === head)
    return {
      mergeBase,
      files: { items: [], truncated: false },
      commits: { items: [], truncated: false },
    };
  const { data } = await reader.get("/repository/compare", {
    from: base,
    to: head,
    straight: "false",
  });
  if (
    !isRecord(data) ||
    !isRecord(data.commit) ||
    data.commit.id !== head ||
    typeof data.compare_timeout !== "boolean" ||
    !Array.isArray(data.diffs) ||
    !Array.isArray(data.commits) ||
    !data.commits.some((c) => isRecord(c) && c.id === head)
  )
    return invalid();
  const commits = data.commits.slice(0, 100).map((row) => {
    if (
      !isRecord(row) ||
      !isGitObjectId(row.id) ||
      typeof row.title !== "string"
    )
      return invalid();
    const time =
      typeof row.committed_date === "string"
        ? Date.parse(row.committed_date)
        : NaN;
    return {
      id: row.id,
      message: row.title.slice(0, 1024),
      ...(Number.isFinite(time) && { committedAt: time }),
    };
  });
  const patches = branchPatches();
  const files = data.diffs.slice(0, 300).map((row) => {
    if (!isRecord(row)) return invalid();
    const entry = gitlabFile(row, mergeBase, head, 1, displayPatchChars);
    return patches.take(
      entry.file,
      row.diff,
      !!entry.row.providerPartial || !!entry.row.submodule,
      entry.row.patchId,
    );
  });
  return {
    mergeBase,
    commits: {
      items: commits,
      truncated: commits.length < data.commits.length,
    },
    files: {
      items: files,
      truncated: data.compare_timeout || files.length < data.diffs.length,
    },
  };
}
