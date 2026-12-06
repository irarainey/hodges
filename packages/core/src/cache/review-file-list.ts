import { type FileSummary, sameListedFile } from "../pulls/context";
import type { Pull } from "./revision-state";
import type { CacheScope } from "./sqlite-store";

type Listing = { digest: string; items: FileSummary[] };

// Keep the comparison used by review writers separate from the display list:
// by the time an open restores reviews, its new display rows are already saved.
export function reconcileFileList(
  pull: Pull,
  number: number,
  digest: string,
  items: FileSummary[],
  correction: boolean,
  store?: CacheScope,
) {
  const kind = "review-file-list";
  const key = String(number);
  if (correction) {
    const saved = store?.get<Listing>(pull.url, kind, key);
    const prior = store
      ? saved?.digest === pull.fileList
        ? saved?.items
        : undefined
      : pull.listedFiles;
    const current = new Map(items.map((file) => [file.path, file]));
    const keep = new Set<string>();
    for (const file of prior ?? []) {
      const next = current.get(file.path);
      if (next && sameListedFile(file, next)) keep.add(file.path);
    }
    store?.retainListedReviews(pull.url, number, pull.fileGeneration, [
      ...keep,
    ]);
    for (const entry of pull.profiles.values())
      for (const path of entry.files.keys())
        if (!keep.has(path)) entry.files.delete(path);
    // A standalone writer started against the old list cannot repopulate it.
    pull.revision = { id: pull.revision.id };
  }
  if (store)
    store.set(
      pull.url,
      kind,
      key,
      { digest, items } satisfies Listing,
      undefined,
      2_000_000,
    );
  else pull.listedFiles = items;
}
