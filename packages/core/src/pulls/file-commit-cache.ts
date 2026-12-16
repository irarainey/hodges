import type { CacheScope } from "../cache/sqlite-store";

type Saved = {
  root: string;
  revision: string;
  origins: [string, string][];
  noHistory?: string[];
  nextPath?: string;
  // Older checkedBulkHistory entries skipped the final few paths.
  checkedAllPaths?: boolean;
};

const kind = "file-commits-v1";

function sameSource(a: Saved | undefined, b: Saved | undefined) {
  return a?.revision === b?.revision && a?.root === b?.root;
}

export function fileCommitCache(
  cache: CacheScope | undefined,
  repository: string,
  number: number,
  azure: boolean,
  root: string,
  revision: string,
) {
  const key = azure ? `azure-parents:${number}` : String(number);
  const initial = cache?.get<Saved>(repository, kind, key);
  const matching = (row?: Saved) =>
    row?.revision === revision && row.root === root ? row : undefined;
  const hit = matching(initial);
  const legacy =
    azure && !hit?.checkedAllPaths
      ? matching(cache?.get<Saved>(repository, kind, String(number)))
      : undefined;
  return {
    hit,
    legacy,
    save(progress: Omit<Saved, "root" | "revision">) {
      if (!cache) return;
      const next = { ...progress, root, revision };
      cache.transaction(() => {
        const latest = cache.get<Saved>(repository, kind, key);
        if (latest && sameSource(latest, next)) {
          const origins = new Map([...next.origins, ...latest.origins]);
          next.origins = [...origins];
          next.noHistory = [
            ...new Set([
              ...(next.noHistory ?? []),
              ...(latest.noHistory ?? []),
            ]),
          ].filter((path) => !origins.has(path));
          if (latest.checkedAllPaths) next.checkedAllPaths = true;
          if (latest.nextPath !== initial?.nextPath)
            next.nextPath = latest.nextPath;
        } else if (!sameSource(latest, initial)) {
          // A concurrent open replaced or cleared this comparison.
          return;
        }
        cache.set(repository, kind, key, next);
      });
    },
  };
}
