import type { ApiClient } from "@workspace/core/contracts";

export async function listRepositoryBranches(
  api: ApiClient,
  repository: string,
  signal: AbortSignal,
) {
  const names = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 1; ; page++) {
    const result = await api.listBranches(repository, cursor ?? page, signal);
    signal.throwIfAborted();
    for (const name of result.branches) names.add(name);
    if (!result.more) {
      names.add(result.defaultBranch);
      return {
        defaultBranch: result.defaultBranch,
        names: [...names].sort((a, b) => a.localeCompare(b)),
      };
    }
    cursor = result.cursor;
    if (cursor) {
      if (cursors.has(cursor))
        throw new Error(
          "The provider repeated a page of branches. Retry loading the list.",
        );
      cursors.add(cursor);
    }
  }
}
