import { recordHandledException } from "../../observability/host-diagnostics";
import type { CacheEntry, Reader } from "../../repository/conditional-read";
import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import { pinnedAzureDiff } from "../azure-diff-cache";
import { azureDiffQuery } from "../changed-files";

export async function azureFileCount(
  base: string | undefined,
  head: string | undefined,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  cache?: CacheEntry,
) {
  if (!isGitObjectId(base) || !isGitObjectId(head)) return;
  // Azure's aggregate changeCounts includes folders. Count files from the
  // merge base to the PR head, not differences introduced on the target branch.
  const query = azureDiffQuery({ root, get: reader.get }, base, head, true);
  try {
    return await pinnedAzureDiff(query, reader.get, cache, signal).count();
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    recordHandledException("pull-metadata", error);
  }
}
