import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import { fileLookup } from "../pulls/changed-files";
import type { RepositoryGrant } from "../repository/address";
import {
  type AzureReviewPreviews,
  azureSidesReadable,
} from "./azure-review-previews";
import type { FileChange } from "./patch";
import {
  displayPatchChars,
  previewKind,
  type StoredPreview,
  savePreview,
} from "./preview";
import { snapshotChange } from "./snapshot-change";

export async function readFileChange(
  ...args: Parameters<typeof readFileChangeSource>
): Promise<FileChange> {
  return (await readFileChangeSource(...args)).change;
}

export async function readFileChangeSource(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  path: unknown,
  signal: AbortSignal,
  cache?: CacheScope,
  previews?: AzureReviewPreviews,
) {
  const selected = await fileLookup(
    grant,
    credentials,
    number,
    path,
    signal,
    !!cache || !!previews,
    cache,
  );
  signal.throwIfAborted();
  const { ctx, stamp } = selected;
  const source = (change: FileChange, githubPullPatch = false) => ({
    change,
    ctx,
    githubPullPatch,
  });
  const key = JSON.stringify([number, path]);
  const hit =
    !ctx.gitlab &&
    stamp &&
    cache?.get<StoredPreview>(grant.url, previewKind, key);
  if (hit && hit.stamp === stamp) {
    // GitHub's PR detail and files APIs use the same PR-read permission. An
    // Azure patch also used item reads: recheck those exact paths and commits
    // without downloading their contents before returning the stored patch.
    if (ctx.github) {
      if (selected.matchesListing(hit.change)) return source(hit.change, true);
    } else if (
      await azureSidesReadable(ctx, hit.change, hit.before, hit.after, signal)
    )
      return source({
        ...hit.change,
        commits: { before: hit.before, after: hit.after },
      });
  }
  const entry = await selected.locate(displayPatchChars);
  signal.throwIfAborted();
  const handoff = !ctx.github && !ctx.gitlab && previews && stamp;
  const result = await snapshotChange(
    { ...selected, entry },
    signal,
    handoff ? "azure-handoff" : false,
  );
  // A GitLab MR listing is mutable. Its stored contents may also require
  // repository access beyond permission to read the MR, so never replay it.
  if (ctx.gitlab) await selected.verify();
  if (result.kind !== "patch") return source(result);
  const {
    githubPullPatch,
    fileContext: _context,
    contentsDiff: _contents,
    completePatch: _full,
    ...change
  } = result;
  const commits = {
    before: typeof entry.before === "string" ? entry.before : undefined,
    after: typeof entry.after === "string" ? entry.after : undefined,
  };
  if (!ctx.gitlab && (cache || handoff) && stamp) {
    await selected.verify();
    signal.throwIfAborted();
    // A reconstructed GitHub patch requires Contents access on every read.
    if (handoff) previews.remember(stamp, entry, result);
    if (cache && (!ctx.github || githubPullPatch))
      savePreview(cache, grant.url, number, {
        stamp,
        change,
        ...commits,
      });
  }
  return source(ctx.github ? change : { ...change, commits }, githubPullPatch);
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
