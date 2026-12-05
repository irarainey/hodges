import { createHash } from "node:crypto";
import { incompleteHunk } from "../diff/preview";
import { RepositoryError } from "../repository/errors";
import { gitlabCommitUrl } from "../repository/gitlab-urls";
import {
  type DetailList,
  isRecord,
  list,
  object,
  type PullContext,
  text,
} from "./context";
import { collect, hasNextPage } from "./pagination";
import type { ProviderFile } from "./snapshots/patches";

export function gitlabDiffPage(
  ctx: PullContext,
  params: Record<string, string>,
  commit?: string,
) {
  if (commit === undefined) return ctx.read("/diffs", params);
  const url = gitlabCommitUrl(ctx.root, commit);
  url.pathname += "/diff";
  url.search = new URLSearchParams(params).toString();
  return ctx.get(url);
}

function completeDiff(row: Record<string, unknown>, patch: string) {
  return (
    row.collapsed !== true &&
    row.too_large !== true &&
    patch.startsWith("@@ ") &&
    !patch.includes("\0") &&
    !/^(?!@@ |[ +-]|\\ No newline at end of file|$)/m.test(patch) &&
    /^[+-]/m.test(patch) &&
    !incompleteHunk(patch)
  );
}

export function gitlabChangedLines(patch: string) {
  let additions = 0,
    deletions = 0;
  for (let start = 0; start < patch.length; ) {
    if (patch[start] === "+") additions++;
    else if (patch[start] === "-") deletions++;
    const end = patch.indexOf("\n", start);
    if (end < 0) break;
    start = end + 1;
  }
  return { additions, deletions };
}

// Commit diff pagination can stop without signalling overflow. The commit's
// independent stats witness omissions; missing text must be reconstructed
// before the final check. Binary and mode-only changes add no text lines.
export function verifyGitlabCommitListing(
  entries: DetailList<ProviderFile>,
  stats: unknown,
  final: boolean,
) {
  const missing = () =>
    new RepositoryError(
      "GitLab did not return the complete commit file listing. No commit rating was assigned.",
    );
  if (
    entries.truncated ||
    !isRecord(stats) ||
    !Number.isSafeInteger(stats.additions) ||
    !Number.isSafeInteger(stats.deletions)
  )
    throw missing();
  let added = 0,
    deleted = 0;
  for (const { gitlabDiff } of entries.items) {
    if (!gitlabDiff?.lines) {
      if (!final) return;
      continue;
    }
    added += gitlabDiff.lines.additions;
    deleted += gitlabDiff.lines.deletions;
  }
  if (added !== stats.additions || deleted !== stats.deletions) throw missing();
}

function gitlabFile(
  row: Record<string, unknown>,
  before: unknown,
  after: unknown,
  page: number,
  patchChars?: number,
  commit?: string,
  selected?: string,
): ProviderFile {
  const oldPath = text(row.old_path, "change.path");
  const newPath = text(row.new_path, "change.path");
  const path = row.deleted_file === true ? oldPath : newPath;
  const status =
    row.new_file === true
      ? "added"
      : row.deleted_file === true
        ? "removed"
        : row.renamed_file === true
          ? "renamed"
          : "modified";
  const patch =
    patchChars !== undefined &&
    (selected === undefined || path === selected) &&
    typeof row.diff === "string"
      ? row.diff
      : undefined;
  const complete = patch !== undefined && completeDiff(row, patch);
  return {
    file: {
      path,
      status,
      ...(oldPath !== newPath && { previousPath: oldPath }),
    },
    before,
    after,
    gitlabDiff: {
      page,
      commit,
      ...(commit && complete && { lines: gitlabChangedLines(patch) }),
    },
    row: {
      submodule: row.a_mode === "160000" || row.b_mode === "160000",
      ...(patch !== undefined &&
        patchChars !== undefined && {
          patch: patch.slice(0, patchChars + 1),
          providerPartial: !complete,
          clipped: patch.length > patchChars + 1,
          patchId: createHash("sha256").update(patch).digest("hex"),
        }),
    },
  };
}

export async function gitlabFiles(
  ctx: PullContext,
  before: unknown,
  after: unknown,
  selected?: string,
  patchChars?: number,
  commit?: string,
) {
  let announced = 0;
  const files = await collect(
    async (cursor) => {
      const page = Number(cursor || "1");
      const { data, headers } = await gitlabDiffPage(
        ctx,
        { per_page: "100", page: String(page) },
        commit,
      );
      const total = headers.get("x-total");
      if (total && /^\d+$/.test(total))
        announced = Math.max(announced, Number(total));
      return {
        items: list(data).map((value) =>
          gitlabFile(
            object(value),
            before,
            after,
            page,
            patchChars,
            commit,
            selected,
          ),
        ),
        next: hasNextPage(headers, true) ? String(page + 1) : null,
      };
    },
    selected === undefined
      ? undefined
      : (entry) => entry.file.path === selected,
  );
  if (selected === undefined) {
    // Both endpoints can stop at GitLab.com's diff limit without a next page.
    // MR changes_count is asynchronous and becomes "1000+" for large changes.
    const listed = files.items.length;
    if (
      listed >= 1000 ||
      announced > listed ||
      new Set(files.items.map((entry) => entry.file.path)).size !== listed
    )
      files.truncated = true;
    if (commit === undefined) {
      const count = ctx.pr.changes_count;
      if (
        typeof count !== "string" ||
        !/^\d+$/.test(count) ||
        Number(count) !== listed
      )
        files.truncated = true;
    }
  }
  return files;
}
