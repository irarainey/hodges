import { createHash } from "node:crypto";
import { incompleteHunk } from "../diff/preview";
import { validatedRead } from "../repository/conditional-read";
import { RepositoryError } from "../repository/errors";
import { gitlabCommitDiffPage, gitlabDiffRows } from "./commit-pages";
import {
  type DetailList,
  isRecord,
  list,
  object,
  type PullContext,
  text,
} from "./context";
import { collect, hasNextPage } from "./pagination";
import {
  readPatchBodies,
  savePatchBody,
  storePatchBody,
} from "./snapshots/patch-bodies";
import type { ProviderFile } from "./snapshots/patches";

type DiffPage = {
  items: ReturnType<typeof gitlabDiffRows>;
  total: string | null;
  bodyKeys?: (string | null)[];
};

export async function gitlabDiffPage(
  ctx: PullContext,
  params: Record<string, string>,
  commit?: string,
  listingOnly = false,
) {
  if (commit !== undefined) return gitlabCommitDiffPage(ctx, commit, params);
  if (!ctx.immutable) return ctx.read("/diffs", params);
  const url = new URL(`${ctx.root.href}/${ctx.pr.iid}/diffs`);
  url.search = new URLSearchParams(params).toString();
  const cache = ctx.immutable;
  const { scope, repository, signal } = cache;
  const { value, more } = await validatedRead<DiffPage>(
    ctx,
    url,
    (data, headers) => ({
      items: gitlabDiffRows(data),
      total: headers.get("x-total"),
    }),
    signal,
    { scope, repository, kind: "mr-diff-page-v3", key: url.href },
    {
      compact(page) {
        const bodyKeys = scope.transaction(() =>
          page.items.map(({ diff }) => {
            if (typeof diff !== "string") return null;
            const hash = createHash("sha256").update(diff).digest("hex");
            storePatchBody(cache, hash, diff);
            return hash;
          }),
        );
        return {
          ...page,
          bodyKeys,
          items: page.items.map(({ diff: _, ...file }) => file),
        };
      },
      restore(page) {
        if (listingOnly) return page;
        const keys = page.bodyKeys;
        if (!keys || keys.length !== page.items.length) return;
        const hashes = keys.filter((key) => key !== null);
        const patches = readPatchBodies(cache, hashes);
        const items: DiffPage["items"] = [];
        for (const [i, file] of page.items.entries()) {
          const key = keys[i];
          if (key === null) items.push(file);
          else {
            const diff = patches.get(key);
            if (diff === undefined) return;
            items.push({ ...file, diff });
          }
        }
        return { ...page, items };
      },
    },
  );
  const headers = new Headers();
  if (more) headers.set("x-next-page", String(Number(params.page) + 1));
  if (value.total && /^\d+$/.test(value.total))
    headers.set("x-total", value.total);
  return { data: value.items, headers };
}

export function completeGitlabDiff(
  row: Record<string, unknown>,
  patch: string,
) {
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

export function gitlabFile(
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
  const complete = patch !== undefined && completeGitlabDiff(row, patch);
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
      ...(row.a_mode !== row.b_mode &&
        typeof row.a_mode === "string" &&
        /^[0-7]{6}$/.test(row.a_mode) &&
        typeof row.b_mode === "string" &&
        /^[0-7]{6}$/.test(row.b_mode) && {
          modeChange: `old mode ${row.a_mode}\nnew mode ${row.b_mode}`,
        }),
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
  {
    selected,
    patchChars,
    commit,
  }: {
    selected?: string;
    patchChars?: number;
    commit?: string;
  } = {},
) {
  let announced = 0;
  const files = await collect(
    async (cursor) => {
      const page = Number(cursor || "1");
      const params = { per_page: "100", page: String(page) };
      const project = (data: unknown, headers: Headers) => ({
        total: headers.get("x-total"),
        items: list(data).map((value) => {
          const row = object(value);
          const entry = gitlabFile(
            row,
            before,
            after,
            page,
            patchChars,
            commit,
            selected,
          );
          savePatchBody(ctx, entry, row.diff);
          return entry;
        }),
      });
      const { data, headers } = await gitlabDiffPage(
        ctx,
        params,
        commit,
        patchChars === undefined,
      );
      const value = project(data, headers);
      const more = hasNextPage(headers, true);
      if (value.total && /^\d+$/.test(value.total))
        announced = Math.max(announced, Number(value.total));
      return {
        items: value.items,
        next: more ? String(page + 1) : null,
      };
    },
    selected === undefined
      ? undefined
      : (entry) => entry.file.path === selected,
  );
  if (selected === undefined) {
    // Both endpoints can stop at GitLab's diff limit without a next page.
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
