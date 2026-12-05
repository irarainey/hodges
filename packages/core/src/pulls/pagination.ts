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
  { read, gitlab }: PullContext,
  path: string,
  project: (row: Record<string, unknown>, page: number) => T,
  match?: (item: T) => boolean,
) {
  async function load(page: number) {
    const { data, headers } = await read(path, {
      per_page: "100",
      page: String(page),
    });
    return {
      items: list(data).map((row) => project(object(row), page)),
      links: headers.get("link") ?? "",
      more: hasNextPage(headers, gitlab),
    };
  }
  const items: T[] = [];
  let batch = [await load(1)];
  let page = 0;
  while (true) {
    for (const result of batch) {
      page++;
      if (match) {
        const found = result.items.find(match);
        if (found !== undefined) return { items: [found], truncated: false };
      } else items.push(...result.items);
      if (!result.more) return { items, truncated: false };
      if (page === 30) return { items, truncated: true };
    }
    // GitHub's last-page hint lets us overlap a small window of reads.
    // Only use the number, never a URL from the header. Keep lookups lazy.
    const last = githubLastPage(batch.at(-1)?.links ?? "");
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
