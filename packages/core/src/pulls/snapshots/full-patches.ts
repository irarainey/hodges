import { createHash } from "node:crypto";
import { reviewPatchChars } from "../../diff/preview";
import { RepositoryError } from "../../repository/errors";
import { githubCommitPage } from "../commit-pages";
import { isRecord, type PullContext } from "../context";
import { gitlabDiffPage } from "../gitlab-diffs";
import { savedPatchBody } from "./patch-bodies";
import type { ProviderFile } from "./patches";

// Workers share in-flight page reads. Keep at most one bounded page for later
// workers; the hash from the original listing remains authoritative on every hit.
export function fullPatchReader(
  ctx: PullContext,
  entries: readonly ProviderFile[] = [],
) {
  const pending = new Map<string, Promise<Map<string, string>>>();
  const remaining = new Set(entries.map((entry) => entry.file.path));
  let retained: { key: string; patches: Map<string, string> } | undefined;
  return async (entry: ProviderFile) => {
    const saved = savedPatchBody(ctx, entry);
    if (saved !== undefined) return saved;
    const page = String(entry.gitlabDiff?.page ?? entry.githubPage ?? 1);
    const key = JSON.stringify([entry.after, page]);
    const path = entry.file.path;
    remaining.delete(path);
    let patch = retained?.key === key ? retained.patches.get(path) : undefined;
    if (patch === undefined) {
      let reading = pending.get(key);
      if (!reading) {
        const request = entry.gitlabDiff
          ? gitlabDiffPage(
              ctx,
              { per_page: "100", page },
              entry.gitlabDiff.commit,
            )
          : entry.after
            ? githubCommitPage(ctx, String(entry.after), Number(page)).then(
                ({ row }) => ({ data: row }),
              )
            : ctx.read("/files", { per_page: "100", page });
        reading = request
          .then(({ data }) => {
            const rows = isRecord(data) ? data.files : data;
            const patches = new Map<string, string>();
            const keep = new Map<string, string>();
            let bytes = 0;
            for (const row of Array.isArray(rows) ? rows : []) {
              if (
                !isRecord(row) ||
                row.collapsed === true ||
                row.too_large === true
              )
                continue;
              const filename = entry.gitlabDiff
                ? row.deleted_file === true
                  ? row.old_path
                  : row.new_path
                : row.filename;
              const diff = entry.gitlabDiff ? row.diff : row.patch;
              if (
                typeof filename !== "string" ||
                typeof diff !== "string" ||
                diff.length <= reviewPatchChars
              )
                continue;
              patches.set(filename, diff);
              if (!remaining.has(filename)) continue;
              const size = Buffer.byteLength(diff);
              if (size + bytes <= 2_000_000) {
                bytes += size;
                keep.set(filename, diff);
              }
            }
            retained = { key, patches: keep };
            return patches;
          })
          .finally(() => pending.delete(key));
        pending.set(key, reading);
      }
      patch = (await reading).get(path);
    }
    if (
      patch === undefined ||
      createHash("sha256").update(patch).digest("hex") !== entry.row.patchId
    )
      throw new RepositoryError(
        "The diff changed during review. Refresh the PR and try again.",
      );
    if (retained?.key === key) retained.patches.delete(path);
    return patch;
  };
}
