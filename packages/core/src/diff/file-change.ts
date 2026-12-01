import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import { fileLookup } from "../pulls/changed-files";
import type { RepositoryGrant } from "../repository/address";
import { isGitObjectId } from "../repository/object-id";
import { itemUrl, sides } from "./file-contents";
import type { FileChange } from "./patch";
import {
  displayPatchChars,
  previewKind,
  type StoredPreview,
  savePreview,
} from "./preview";
import { snapshotChange } from "./snapshot-change";

export async function readFileChange(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  path: unknown,
  signal: AbortSignal,
  cache?: CacheScope,
): Promise<FileChange> {
  const selected = await fileLookup(
    grant,
    credentials,
    number,
    path,
    signal,
    !!cache,
  );
  signal.throwIfAborted();
  const { ctx, stamp } = selected;
  const key = JSON.stringify([number, path]);
  const hit = stamp && cache?.get<StoredPreview>(grant.url, previewKind, key);
  if (hit && hit.stamp === stamp) {
    // GitHub's PR detail and files APIs use the same PR-read permission. An
    // Azure patch also used item reads: recheck those exact paths and commits
    // without downloading their contents before returning the stored patch.
    if (ctx.github) return hit.change;
    const allowed = await Promise.all(
      sides(hit.change, hit.before, hit.after).map(async (side) => {
        if (!side) return true;
        const { data } = await ctx.get(
          itemUrl(ctx.root, side.path, side.version, false),
        );
        return (
          !!data &&
          typeof data === "object" &&
          "objectId" in data &&
          isGitObjectId(data.objectId)
        );
      }),
    );
    signal.throwIfAborted();
    if (allowed.every(Boolean))
      return {
        ...hit.change,
        commits: { before: hit.before, after: hit.after },
      };
  }
  const entry = await selected.locate(displayPatchChars);
  signal.throwIfAborted();
  const change = await snapshotChange({ ...selected, entry }, signal, false);
  if (change.kind !== "patch") return change;
  const commits = {
    before: typeof entry.before === "string" ? entry.before : undefined,
    after: typeof entry.after === "string" ? entry.after : undefined,
  };
  if (cache && stamp) {
    await selected.verify();
    signal.throwIfAborted();
    // A reconstructed GitHub patch requires Contents access on every read.
    if (!ctx.github || (entry.row.patch && !entry.row.providerPartial))
      savePreview(cache, grant.url, number, {
        stamp,
        change,
        ...commits,
      });
  }
  return ctx.github ? change : { ...change, commits };
}

export { relatedFileText } from "./file-contents";
export {
  type FileChange,
  type FilePatch,
  type FileSelection,
  type FindingCheck,
  type ReviewPatch,
  reviewContext,
} from "./patch";

export { snapshotChange } from "./snapshot-change";
