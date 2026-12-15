import type { BranchComparison, BranchFile } from "../contracts/branches";
import { azureVersions } from "../diff/azure-versions";
import { countPatchChanges } from "../diff/lines";
import { versionsPatch } from "../diff/versions-patch";
import { recordHandledException } from "../observability/host-diagnostics";
import { isChangedFilePath } from "../pulls/changed-file-path";
import { azureDiffQuery, azureFileEntries } from "../pulls/changed-files";
import { commitTime } from "../pulls/commit-time";
import { isRecord } from "../pulls/context";
import { hasDuplicatePaths } from "../pulls/github-files";
import type { ProviderFile } from "../pulls/snapshots/patches";
import { RepositoryAccessError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import { invalid } from "./errors";
import { branchPatches } from "./patches";
import type { BranchReader } from "./refs";

async function changes(reader: BranchReader, base: string, head: string) {
  const { url } = azureDiffQuery(
    { root: reader.root, get: reader.readUrl },
    base,
    head,
    true,
  );
  const entries: ProviderFile[] = [];
  let mergeBase: string | undefined,
    ahead: number | undefined,
    skip = 0;
  for (let page = 0; page < 30; page++) {
    reader.signal.throwIfAborted();
    url.searchParams.set("$skip", String(skip));
    const { data } = await reader.readUrl(url);
    if (
      !isRecord(data) ||
      !isGitObjectId(data.commonCommit) ||
      (mergeBase && data.commonCommit !== mergeBase) ||
      (data.baseCommit !== undefined && data.baseCommit !== base) ||
      (data.targetCommit !== undefined && data.targetCommit !== head) ||
      !Array.isArray(data.changes) ||
      data.changes.length > 100
    )
      return invalid();
    mergeBase = data.commonCommit;
    if (page === 0) {
      if (
        typeof data.aheadCount !== "number" ||
        !Number.isSafeInteger(data.aheadCount) ||
        data.aheadCount < 0
      )
        return invalid();
      ahead = data.aheadCount;
    }
    const listed = azureFileEntries(
      data.changes,
      mergeBase,
      head,
      "commit-comparison",
    );
    const room = 300 - entries.length;
    entries.push(...listed.slice(0, room));
    const done =
      data.allChangesIncluded === true ||
      (data.allChangesIncluded !== false && data.changes.length < 100);
    if (done || !data.changes.length || entries.length === 300 || page === 29)
      return {
        entries,
        mergeBase,
        ahead,
        truncated: listed.length > room || !done,
      };
    skip += data.changes.length;
  }
  return invalid();
}

async function commits(
  reader: BranchReader,
  base: string,
  head: string,
  ahead: number,
) {
  if (!ahead) return { items: [], truncated: false };
  // Azure walks from compareVersion and excludes commits reachable from itemVersion.
  const { data } = await reader.get("/commits", {
    "searchCriteria.compareVersion.versionType": "commit",
    "searchCriteria.compareVersion.version": head,
    "searchCriteria.itemVersion.versionType": "commit",
    "searchCriteria.itemVersion.version": base,
    "searchCriteria.$top": "100",
  });
  if (
    !isRecord(data) ||
    !Array.isArray(data.value) ||
    data.value.length > Math.min(100, ahead)
  )
    return invalid();
  const items = data.value.map((row) => {
    if (
      !isRecord(row) ||
      !isGitObjectId(row.commitId) ||
      typeof row.comment !== "string"
    )
      return invalid();
    return {
      id: row.commitId,
      message: row.comment.split("\n", 1)[0].slice(0, 1024),
      committedAt: commitTime(row),
    };
  });
  if (
    !items.some((row) => row.id === head) ||
    items.some((row) => row.id === base) ||
    new Set(items.map((row) => row.id)).size !== items.length
  )
    return invalid();
  return { items, truncated: items.length < ahead };
}

async function readPatch(reader: BranchReader, entry: ProviderFile) {
  const ctx = {
    root: reader.root,
    get: reader.readUrl,
    request: reader.request,
  };
  try {
    const versions = await azureVersions(ctx, entry);
    if ("reason" in versions) return;
    return (
      await versionsPatch(
        entry.file,
        versions.before,
        versions.after,
        reader.signal,
      )
    ).patch;
  } catch (error) {
    reader.signal.throwIfAborted();
    if (
      !(error instanceof RepositoryAccessError) ||
      (error.status !== 403 && error.status !== 404)
    )
      throw error;
    recordHandledException("file-diff", error);
  }
}

async function files(
  reader: BranchReader,
  entries: ProviderFile[],
  selected?: string,
) {
  const patches = branchPatches(selected);
  const items: BranchFile[] = [];
  if (hasDuplicatePaths(entries.map(({ file }) => file))) return invalid();
  for (const { file } of entries)
    if (
      !isChangedFilePath(file.path) ||
      (file.previousPath !== undefined && !isChangedFilePath(file.previousPath))
    )
      return invalid();
  const wanted = (entry: ProviderFile) =>
    patches.wanted(entry.file.path) && !entry.row.submodule;
  // Bound concurrent file reads and spend the snapshot budget in listing order.
  for (let i = 0; i < entries.length; i += 4) {
    reader.signal.throwIfAborted();
    const batch = entries.slice(i, i + 4);
    const full = patches.full;
    const sources = await Promise.all(
      batch.map((entry) =>
        !full && wanted(entry) ? readPatch(reader, entry) : undefined,
      ),
    );
    for (const [j, entry] of batch.entries())
      items.push(
        full && wanted(entry)
          ? { ...entry.file, partial: true, deferred: true }
          : patches.take(entry.file, sources[j]),
      );
  }
  return items;
}

// Only consume paths from this freshly authorised comparison. When the bulk
// budget ran out before an item read, refs and filenames alone prove neither
// continued access to its old contents nor equality to a saved assessment.
export async function verifyAzureDeferred(
  reader: BranchReader,
  comparison: BranchComparison,
  paths: ReadonlySet<string>,
) {
  const pending = comparison.files.items.filter(
    (f) => f.deferred && !f.fingerprint && paths.has(f.path),
  );
  for (let i = 0; i < pending.length; i += 4) {
    reader.signal.throwIfAborted();
    await Promise.all(
      pending.slice(i, i + 4).map(async (item) => {
        const { path, status, previousPath } = item;
        const file = { path, status, previousPath };
        const source = await readPatch(reader, {
          file,
          row: {},
          before: comparison.mergeBase,
          after: comparison.head,
        });
        const checked = branchPatches(path).take(file, source);
        if (!checked.partial && checked.patch) {
          item.fingerprint = checked.fingerprint;
          item.fullChangedLines = countPatchChanges(checked.patch);
        } else delete item.deferred;
      }),
    );
  }
}

export async function azureBranchComparison(
  reader: BranchReader,
  base: string,
  head: string,
  selected?: string,
) {
  const { mergeBase, ahead, entries, truncated } = await changes(
    reader,
    base,
    head,
  );
  if (
    ahead === undefined ||
    (ahead === 0) !== (mergeBase === head) ||
    (!ahead && entries.length)
  )
    return invalid();
  const history = await commits(reader, base, head, ahead);
  const items = await files(reader, entries, selected);
  return { mergeBase, commits: history, files: { items, truncated } };
}
