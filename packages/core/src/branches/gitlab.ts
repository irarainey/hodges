import { createHash } from "node:crypto";
import { boundedBody } from "../diff/file-contents";
import { isRecord } from "../pulls/context";
import { completeGitlabDiff, gitlabFile } from "../pulls/gitlab-diffs";
import { RepositoryError } from "../repository/errors";
import { gitObjectIdFor } from "../repository/object-id";
import { branchErrors, invalid } from "./errors";
import { branchPatches, verifiedBranchRename } from "./patches";
import type { BranchReader } from "./refs";

const gitlabId = gitObjectIdFor("gitlab");
const maxCompareResponseBytes = 8 * 1024 * 1024;

async function readCompare(reader: BranchReader, from: string, to: string) {
  // GitLab's compare endpoint does not paginate. Bound the decoded body,
  // including commit metadata and JSON escaping, before parsing any rows.
  const url = new URL("repository/compare", reader.root);
  url.search = new URLSearchParams({ from, to, straight: "false" }).toString();
  try {
    const response = await reader.request(url);
    const body = await boundedBody(response, maxCompareResponseBytes).catch(
      (cause) => {
        throw new RepositoryError(
          branchErrors.interruptedComparison,
          undefined,
          { cause },
        );
      },
    );
    reader.signal.throwIfAborted();
    if (!body) throw new RepositoryError(branchErrors.compareLimit);
    try {
      return JSON.parse(new TextDecoder().decode(body)) as unknown;
    } catch (cause) {
      return invalid(cause);
    }
  } finally {
    reader.signal.throwIfAborted();
  }
}

export async function gitlabComparison(
  reader: BranchReader,
  base: string,
  head: string,
  selected?: string,
) {
  const sameFormat = (id: unknown): id is string =>
    gitlabId(id) && id.length === head.length;
  if (!gitlabId(head) || !sameFormat(base)) return invalid();
  const { data: ancestor } = await reader.get(
    `/repository/merge_base?refs[]=${base}&refs[]=${head}`,
  );
  if (!isRecord(ancestor) || !sameFormat(ancestor.id)) return invalid();
  const mergeBase = ancestor.id.toLowerCase();
  if (mergeBase === head)
    return {
      mergeBase,
      files: { items: [], truncated: false },
      commits: { items: [], truncated: false },
    };
  const data = await readCompare(reader, base, head);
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
    if (!isRecord(row) || !sameFormat(row.id) || typeof row.title !== "string")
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
  const patches = branchPatches(selected);
  const files = [];
  for (const row of data.diffs.slice(0, 300)) {
    if (!isRecord(row)) return invalid();
    const { file, row: metadata } = gitlabFile(row, mergeBase, head, 1);
    if (!patches.wanted(file.path)) {
      files.push({ ...file, partial: true });
      continue;
    }
    const mode = metadata.modeChange;
    const diff = row.diff;
    if (!diff && !patches.full) {
      const move = await verifiedBranchRename(
        reader,
        file,
        mergeBase,
        head,
        metadata,
      );
      if (move) {
        files.push(patches.take(file, move));
        continue;
      }
    }
    const patch =
      typeof mode === "string"
        ? [mode, typeof diff === "string" && diff].filter(Boolean).join("\n")
        : diff;
    files.push(
      patches.take(
        file,
        patch,
        typeof diff !== "string" ||
          !completeGitlabDiff(row, diff) ||
          !!metadata.submodule,
        typeof patch === "string"
          ? createHash("sha256").update(patch).digest("hex")
          : undefined,
      ),
    );
  }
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
