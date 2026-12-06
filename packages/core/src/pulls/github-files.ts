import { createHash } from "node:crypto";
import { incompleteHunk, reviewPatchChars } from "../diff/preview";
import { isGitObjectId } from "../repository/object-id";
import {
  type FileSummary,
  list,
  object,
  type PullContext,
  text,
} from "./context";
import { hasNextPage } from "./pagination";
import { savePatchBody } from "./snapshots/patch-bodies";
import type { ProviderFile } from "./snapshots/patches";

export function hasDuplicatePaths(files: FileSummary[]) {
  return new Set(files.map((file) => file.path)).size !== files.length;
}

export function githubFile(
  row: Record<string, unknown>,
  page: number,
  patchChars?: number,
): ProviderFile {
  return {
    githubPage: page,
    row:
      patchChars === undefined
        ? {}
        : {
            sha: isGitObjectId(row.sha) ? row.sha : undefined,
            patch:
              typeof row.patch === "string"
                ? row.patch.slice(0, patchChars + 1)
                : undefined,
            patchId:
              typeof row.patch === "string" &&
              row.patch.length > reviewPatchChars
                ? createHash("sha256").update(row.patch).digest("hex")
                : undefined,
            clipped:
              typeof row.patch === "string" &&
              row.patch.length > patchChars + 1,
            providerPartial:
              typeof row.patch === "string" &&
              (incompleteHunk(row.patch) ||
                (typeof row.additions === "number" &&
                  (row.patch.match(/^\+/gm)?.length ?? 0) < row.additions) ||
                (typeof row.deletions === "number" &&
                  (row.patch.match(/^-/gm)?.length ?? 0) < row.deletions)),
            additions:
              typeof row.additions === "number" ? row.additions : undefined,
            deletions:
              typeof row.deletions === "number" ? row.deletions : undefined,
          },
    file: {
      path: text(row.filename, "change.path"),
      status: text(row.status, "change.status"),
      previousPath:
        typeof row.previous_filename === "string"
          ? row.previous_filename
          : undefined,
    },
  };
}

export async function githubEvidencePage(
  ctx: PullContext,
  page: number,
  selection?: { path: string; chars: number },
) {
  const { data, headers } = await ctx.read("/files", {
    per_page: "100",
    page: String(page),
  });
  let selected: ProviderFile | undefined;
  const entries = list(data).map((value) => {
    const row = object(value);
    const entry = githubFile(row, page, reviewPatchChars);
    savePatchBody(ctx, entry, row.patch);
    if (selection?.path === entry.file.path) {
      selected =
        selection.chars > reviewPatchChars &&
        entry.row.clipped &&
        typeof row.patch === "string"
          ? {
              ...entry,
              row: {
                ...entry.row,
                patch: row.patch.slice(0, selection.chars + 1),
                clipped: row.patch.length > selection.chars + 1,
              },
            }
          : entry;
    }
    return entry;
  });
  return { number: page, entries, selected, more: hasNextPage(headers) };
}

export type GithubEvidencePage = Awaited<ReturnType<typeof githubEvidencePage>>;
