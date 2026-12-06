import type { CacheScope } from "../cache/sqlite-store";
import type { azureDiffQuery } from "./changed-files";
import { type DetailList, isRecord, type PullContext } from "./context";
import type { ProviderFile } from "./snapshots/patches";

type Store = { scope: CacheScope; repository: string };
type Files = DetailList<ProviderFile>;
type Count = { count: number; truncated: boolean };

// Only for comparisons between two object IDs. Branch comparisons stay live.
export function pinnedAzureDiff(
  query: ReturnType<typeof azureDiffQuery>,
  get: PullContext["get"],
  cache?: Store,
  signal?: AbortSignal,
) {
  const key = query.url.href;
  const paths = "azure-comparison-files-v1",
    counts = "azure-comparison-count-v1";
  async function cached<T>(kind: string) {
    const hit = cache?.scope.get<T>(cache.repository, kind, key);
    if (hit === undefined) return;
    const witness = new URL(key);
    witness.searchParams.set("$top", "0");
    const { data } = await get(witness);
    signal?.throwIfAborted();
    if (
      isRecord(data) &&
      (data.targetCommit === undefined ||
        data.targetCommit === query.url.searchParams.get("targetVersion")) &&
      (Array.isArray(data.changes) ||
        data.targetCommit === query.url.searchParams.get("targetVersion"))
    )
      return hit;
  }
  async function files(
    match?: (entry: ProviderFile) => boolean,
  ): Promise<Files> {
    const hit = await cached<Files>(paths);
    if (hit) {
      if (!match) return hit;
      const found = hit.items.find(match);
      return found
        ? { items: [found], truncated: false }
        : { ...hit, items: [] };
    }
    const value = await query.files((await get(query.url)).data, match);
    signal?.throwIfAborted();
    if (!match && cache)
      cache.scope.transaction(() => {
        cache.scope.set(
          cache.repository,
          paths,
          key,
          value,
          undefined,
          8 * 1024 * 1024,
        );
        cache.scope.set(cache.repository, counts, key, {
          count: value.items.length,
          truncated: value.truncated,
        });
      });
    return value;
  }
  async function count(): Promise<Count> {
    const hit = await cached<Count>(counts);
    if (hit) return hit;
    const { items, truncated } = await files();
    return { count: items.length, truncated };
  }
  return { files, count };
}
