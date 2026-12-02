import { recordHandledException } from "../../observability/host-diagnostics";
import {
  type CacheEntry,
  type Reader,
  validatedRead,
} from "../../repository/conditional-read";
import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import { azureDiffQuery } from "../changed-files";
import type { QueueRow } from "./row";

export async function azureFileCount(
  row: QueueRow,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  cache?: CacheEntry,
) {
  const head = row.item.headCommit;
  if (!isGitObjectId(row.base) || !isGitObjectId(head)) return;
  // Azure's aggregate changeCounts includes folders. Count files from the
  // merge base to the PR head, not differences introduced on the target branch.
  const query = azureDiffQuery({ root, get: reader.get }, row.base, head, true);
  try {
    const { value } = await validatedRead(
      reader,
      query.url,
      async (first) => {
        const { items, truncated } = await query.files(first);
        return { count: items.length, truncated };
      },
      signal,
      cache,
    );
    return value;
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    recordHandledException("pull-metadata", error);
  }
}
