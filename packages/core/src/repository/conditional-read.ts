import type { CacheScope } from "../cache/sqlite-store";
import { hasNextPage } from "../pulls/pagination";
import { RepositoryError } from "./errors";
import {
  confirmsEntityTag,
  isEntityTag,
  type repositoryReader,
} from "./reader";

export type Reader = Pick<
  ReturnType<typeof repositoryReader>,
  "github" | "gitlab" | "get" | "request"
>;

export interface CacheEntry {
  scope: CacheScope;
  repository: string;
  kind: string;
  key: string;
}

// Validate the exact resource, including its permission (e.g. GitHub
// Contents vs Pull requests). Never substitute a cached result on an error.
export async function validatedRead<T>(
  reader: Reader,
  url: URL,
  project: (data: unknown, headers: Headers) => T | Promise<T>,
  signal?: AbortSignal,
  cache?: CacheEntry,
  reduced?: {
    compact(value: T): T;
    restore(value: T): T | undefined;
  },
) {
  signal?.throwIfAborted();
  const hasMore = (headers: Headers) => hasNextPage(headers, reader.gitlab);
  if (!cache) {
    const { data, headers } = await reader.get(url);
    return { value: await project(data, headers), more: hasMore(headers) };
  }
  const { scope, repository, kind, key } = cache;
  const saved = scope.get<{
    url: string;
    etag: string;
    more: boolean;
    value: T;
  }>(repository, kind, key);
  const cached =
    saved?.url === url.href &&
    isEntityTag(saved.etag) &&
    typeof saved.more === "boolean" &&
    saved.value !== undefined
      ? reduced
        ? reduced.restore(saved.value)
        : saved.value
      : undefined;
  const hit = cached !== undefined ? saved : undefined;
  let response = await reader.request(url, hit?.etag);
  signal?.throwIfAborted();
  if (response.status === 304) {
    if (cached !== undefined && hit && confirmsEntityTag(response, hit.etag)) {
      const more =
        response.headers.has("link") ||
        (reader.gitlab && response.headers.has("x-next-page"))
          ? hasMore(response.headers)
          : hit.more;
      if (more !== hit.more) scope.set(repository, kind, key, { ...hit, more });
      return { value: cached, more };
    }
    // A contradictory validator cannot certify this representation. Retry
    // without the condition; repositoryReader rejects an unsolicited 304.
    response = await reader.request(url);
  }
  const data: unknown = await response.json().catch((error: unknown) => {
    signal?.throwIfAborted();
    throw new RepositoryError(
      "Expected repository data. Check the token and repository address.",
      undefined,
      { cause: error },
    );
  });
  const value = await project(data, response.headers);
  signal?.throwIfAborted();
  const more = hasMore(response.headers);
  const etag = response.headers.get("etag");
  if (value !== undefined && isEntityTag(etag)) {
    let stored: T | undefined = value;
    if (JSON.stringify(value).length > 512_000) {
      stored = reduced?.compact(value);
      if (stored !== undefined && JSON.stringify(stored).length > 512_000)
        stored = undefined;
    }
    if (stored !== undefined) {
      scope.set(repository, kind, key, {
        url: url.href,
        etag,
        value: stored,
        more,
      });
      return { value, more };
    }
  }
  if (saved) scope.delete(repository, kind, key);
  return { value, more };
}
