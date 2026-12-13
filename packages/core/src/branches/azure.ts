import type { BranchFile } from "../contracts/branches";
import { azureVersions } from "../diff/azure-versions";
import { versionsPatch } from "../diff/versions-patch";
import { recordHandledException } from "../observability/host-diagnostics";
import {
  azureDiffQuery,
  azureFileEntries,
  isChangedFilePath,
} from "../pulls/changed-files";
import { commitTime } from "../pulls/commit-time";
import { isRecord } from "../pulls/context";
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

async function files(reader: BranchReader, entries: ProviderFile[]) {
  const ctx = {
    root: reader.root,
    get: reader.readUrl,
    request: reader.request,
  };
  const patches = branchPatches();
  const items: BranchFile[] = [];
  async function read(entry: ProviderFile) {
    if (
      !isChangedFilePath(entry.file.path) ||
      (entry.file.previousPath !== undefined &&
        !isChangedFilePath(entry.file.previousPath))
    )
      return invalid();
    if (patches.full) return;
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
  // Bound concurrent file reads and spend the snapshot budget in listing order.
  for (let i = 0; i < entries.length; i += 4) {
    reader.signal.throwIfAborted();
    const batch = entries.slice(i, i + 4);
    const sources = await Promise.all(batch.map(read));
    for (const [j, entry] of batch.entries())
      items.push(patches.take(entry.file, sources[j]));
  }
  return items;
}

export async function azureBranchComparison(
  reader: BranchReader,
  base: string,
  head: string,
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
  const items = await files(reader, entries);
  return { mergeBase, commits: history, files: { items, truncated } };
}
