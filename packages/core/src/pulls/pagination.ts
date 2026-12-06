import { type CacheEntry, validatedRead } from "../repository/conditional-read";
import { RepositoryError } from "../repository/errors";
import {
  type DetailList,
  invalid,
  list,
  object,
  type PullContext,
} from "./context";

// Follow page numbers or opaque cursors, never provider-supplied URLs.
export async function collect<T>(
  load: (cursor: string) => Promise<{ items: T[]; next: string | null }>,
  match?: (item: T) => boolean,
): Promise<DetailList<T>> {
  const items: T[] = [];
  const visited = new Set<string>();
  let cursor: string | null = "";
  while (cursor !== null && visited.size < 30) {
    if (visited.has(cursor)) return invalid("pagination");
    visited.add(cursor);
    const page = await load(cursor);
    if (match) {
      const found = page.items.find(match);
      if (found) return { items: [found], truncated: false };
    } else items.push(...page.items);
    cursor = page.next;
  }
  return { items, truncated: cursor !== null };
}

export async function pages<T>(
  ctx: PullContext,
  path: string,
  project: (row: Record<string, unknown>, page: number) => T,
  match?: (item: T) => boolean,
  display?: { cache: CacheEntry; endpoint: URL; signal?: AbortSignal },
) {
  async function load(page: number) {
    const params = { per_page: "100", page: String(page) };
    const projectPage = (data: unknown, headers: Headers) => ({
      items: list(data).map((row) => project(object(row), page)),
      last: githubLastPage(headers.get("link") ?? ""),
    });
    if (display) {
      const url = new URL(display.endpoint);
      url.search = new URLSearchParams(params).toString();
      const { value, more } = await validatedRead(
        ctx,
        url,
        projectPage,
        display.signal,
        { ...display.cache, key: JSON.stringify([display.cache.key, page]) },
      );
      return { ...value, more };
    }
    const { data, headers } = await ctx.read(path, params);
    return {
      ...projectPage(data, headers),
      more: hasNextPage(headers, ctx.gitlab),
    };
  }
  const items: T[] = [];
  let batch = [await load(1)];
  let page = 0;
  const total =
    ctx.github && (path === "/files" ? ctx.pr.changed_files : ctx.pr.commits);
  let seen = 0;
  while (true) {
    for (const result of batch) {
      page++;
      seen += result.items.length;
      if (typeof total === "number" && seen > total)
        throw new RepositoryError(
          "GitHub returned more files or commits than the PR lists. Refresh and try again.",
        );
      if (match) {
        const found = result.items.find(match);
        if (found !== undefined) return { items: [found], truncated: false };
      } else items.push(...result.items);
      if (!result.more) return { items, truncated: false };
      if (page === 30) return { items, truncated: true };
    }
    // GitHub's last-page hint lets us overlap a small window of reads.
    // Only use the number, never a URL from the header. Keep lookups lazy.
    const last = batch.at(-1)?.last ?? NaN;
    const count =
      !match && Number.isSafeInteger(last) && last > page
        ? Math.min(last - page, 30 - page, 3)
        : 1;
    batch = await Promise.all(
      Array.from({ length: count }, (_, i) => load(page + i + 1)),
    );
  }
}

// Offset-based GitLab endpoints can signal the next page without a Link.
// Only use the hint to advance our own page number on the granted endpoint.
export function hasNextPage(headers: Headers, gitlab = false) {
  return (
    (headers.get("link") ?? "").includes('rel="next"') ||
    (gitlab && /^[1-9]\d*$/u.test(headers.get("x-next-page") ?? ""))
  );
}

// Read page numbers only. Never make requests to URLs supplied in Link headers.
export function githubLastPage(links: string) {
  for (const [, target] of links.matchAll(/<([^<>]*)>;\s*rel="last"/gu)) {
    const page = URL.parse(target, "https://api.github.com")?.searchParams.get(
      "page",
    );
    if (page && /^\d+$/u.test(page)) return Number(page);
  }
  return Number.NaN;
}
