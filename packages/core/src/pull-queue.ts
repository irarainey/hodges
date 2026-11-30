import type { Credentials } from "./contracts";
import {
  azureApprovers,
  githubCountedComments,
  pullFeedbackReader,
} from "./pull-feedback";
import {
  azureDescriptionVersion,
  isEntityTag,
  type PullPage,
  type PullSummary,
  pullPageSize,
  type QueueRating,
  queueItem,
  queueReview,
  queueStamp,
  RepositoryAccessError,
  RepositoryError,
  type RepositoryGrant,
  repositoryReader,
  validatePage,
} from "./repositories";
import type { CacheScope } from "./sqlite-store";

type Reader = Pick<
  ReturnType<typeof repositoryReader>,
  "github" | "get" | "request"
>;
interface CacheEntry {
  scope: CacheScope;
  repository: string;
  kind: string;
  key: string;
}

// Validate the exact resource, including its permission (e.g. GitHub
// Contents vs Pull requests). Never substitute a cached result on an error.
async function validatedRead<T>(
  reader: Reader,
  url: URL,
  project: (data: unknown) => T | Promise<T>,
  signal?: AbortSignal,
  cache?: CacheEntry,
) {
  signal?.throwIfAborted();
  const hasMore = (headers: Headers) =>
    (headers.get("link") ?? "").includes('rel="next"');
  if (!cache) {
    const { data, headers } = await reader.get(url);
    return { value: await project(data), more: hasMore(headers) };
  }
  const { scope, repository, kind, key } = cache;
  const saved = scope.get<{
    url: string;
    etag: string;
    more: boolean;
    value: T;
  }>(repository, kind, key);
  const hit =
    saved?.url === url.href &&
    isEntityTag(saved.etag) &&
    typeof saved.more === "boolean" &&
    saved.value !== undefined
      ? saved
      : undefined;
  let response = await reader.request(url, hit?.etag);
  signal?.throwIfAborted();
  if (response.status === 304) {
    const tag = response.headers.get("etag");
    if (
      hit &&
      (tag === null ||
        tag.replace(/^W\//u, "") === hit.etag.replace(/^W\//u, ""))
    ) {
      const more = response.headers.has("link")
        ? hasMore(response.headers)
        : hit.more;
      if (more !== hit.more) scope.set(repository, kind, key, { ...hit, more });
      return { value: hit.value, more };
    }
    // A contradictory validator cannot certify this representation. Retry
    // without the condition; repositoryReader rejects an unsolicited 304.
    response = await reader.request(url);
  }
  const data: unknown = await response.json().catch(() => {
    signal?.throwIfAborted();
    throw new RepositoryError(
      "Expected repository data. Check the token and repository address.",
    );
  });
  const value = await project(data);
  signal?.throwIfAborted();
  const more = hasMore(response.headers);
  const etag = response.headers.get("etag");
  if (
    value !== undefined &&
    isEntityTag(etag) &&
    JSON.stringify(value).length <= 512_000
  )
    scope.set(repository, kind, key, { url: url.href, etag, value, more });
  else if (hit) scope.delete(repository, kind, key);
  return { value, more };
}

async function describeRow(row: unknown, github: boolean) {
  const item = await queueItem(row, github);
  const base = row && typeof row === "object" && Reflect.get(row, "base")?.sha;
  const commits = row && typeof row === "object" && Reflect.get(row, "commits");
  return {
    item,
    stamp: queueStamp(row, github),
    base: typeof base === "string" ? base : undefined,
    commits: isCount(commits) ? commits : undefined,
    approvers: github ? undefined : azureApprovers(row),
    countedComments: github ? githubCountedComments(row) : undefined,
    useSourceBranch:
      !github &&
      !(row && typeof row === "object" && Reflect.get(row, "forkSource")),
  };
}
type QueueRow = Awaited<ReturnType<typeof describeRow>>;

// Read page numbers only. Never make requests to URLs supplied in Link headers.
export function githubLastPage(links: string) {
  return Number(
    links.match(/<[^>]*[?&]page=(\d+)(?:&[^>]*)?>;\s*rel="last"/u)?.[1],
  );
}

async function compareUsingPullCommits(
  get: Reader["get"],
  root: URL,
  row: QueueRow,
  number: number,
): Promise<NonNullable<PullSummary["comparison"]>> {
  const unavailable =
    "GitHub could not compare these branches. For a private repository, grant Contents: Read-only and refresh.";
  const { data, headers } = await get(
    new URL(`${root.href}/${number}/commits?per_page=1`),
  );
  if (
    !Array.isArray(data) ||
    data.length > 1 ||
    (data.length === 1 && typeof data[0]?.sha !== "string")
  )
    return { unavailable };
  const links = headers.get("link") ?? "";
  const last = githubLastPage(links);
  const count = !links.includes('rel="next"')
    ? data.length
    : last > 1 && last < 250 && isCount(last)
      ? last
      : undefined;
  // GitHub caps the PR commits endpoint at 250. The detail response, unlike
  // the list response, includes the full commit count even above that cap.
  const ahead = row.commits ?? count;
  const sha = row.base;
  const parents: unknown = data[0]?.parents;
  // A parent at the target tip proves the PR includes the whole target.
  // A different parent does not tell us how far the target has advanced.
  const behind =
    typeof sha === "string" &&
    /^[a-f0-9]{40}$/iu.test(sha) &&
    Array.isArray(parents) &&
    parents.some((parent) => parent?.sha === sha)
      ? 0
      : undefined;
  return ahead !== undefined && behind !== undefined
    ? { ahead, behind }
    : { ahead, behind, unavailable };
}

export async function readQueueItem(
  row: Record<string, unknown>,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  rating?: QueueRating,
): Promise<PullSummary> {
  const described = await describeRow(row, reader.github);
  const [item, feedback] = await Promise.all([
    compareRow(described, root, reader, signal, rating),
    pullFeedbackReader(reader, root, signal)(
      described.item.number,
      described.approvers,
      described.countedComments,
    ),
  ]);
  return {
    ...item,
    ...feedback,
    ...(!reader.github && {
      descriptionVersion: await azureDescriptionVersion(row.description),
    }),
  };
}

function rated(row: QueueRow, rating?: QueueRating) {
  const report = rating?.(row.item.number, row.stamp);
  return { ...row.item, ...queueReview(report) };
}

async function compareRow(
  row: QueueRow,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  rating?: QueueRating,
  cache?: CacheEntry,
): Promise<PullSummary> {
  signal?.throwIfAborted();
  const { github, get } = reader;
  const item = rated(row, rating);
  // Azure's lastMergeSourceCommit can lag the live branch. For a fork, a
  // same-named branch in the target repository is not the PR source.
  const { useSourceBranch } = row;
  const head = useSourceBranch ? item.source : item.headCommit;
  if (
    !head ||
    (!useSourceBranch && !/^[0-9a-f]{40}$/iu.test(head)) ||
    !item.target
  )
    return {
      ...item,
      comparison: {
        unavailable: "The provider did not supply both branch tips.",
      },
    };

  const url = github
    ? new URL(`compare/${encodeURIComponent(item.target)}...${head}`, root)
    : new URL("diffs/commits", root);
  url.search = new URLSearchParams(
    github
      ? // Counts are top-level on every page; only page one includes file patches.
        { per_page: "1", page: "2" }
      : {
          "api-version": "7.1",
          baseVersionType: "branch",
          baseVersion: item.target,
          targetVersionType: useSourceBranch ? "branch" : "commit",
          targetVersion: head,
          $top: "0",
        },
  ).toString();
  try {
    const { value } = await validatedRead(
      reader,
      url,
      (data) => {
        if (!data || typeof data !== "object") return;
        const ahead: unknown = Reflect.get(
          data,
          github ? "ahead_by" : "aheadCount",
        );
        const behind: unknown = Reflect.get(
          data,
          github ? "behind_by" : "behindCount",
        );
        if (isCount(ahead) && isCount(behind)) return { ahead, behind };
      },
      signal,
      cache,
    );
    signal?.throwIfAborted();
    if (value) return { ...item, comparison: value };
    return {
      ...item,
      comparison: {
        unavailable: "The provider did not return both commit counts.",
      },
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    if (github && (error.status === 403 || error.status === 404)) {
      try {
        const comparison = await compareUsingPullCommits(
          get,
          root,
          row,
          item.number,
        );
        signal?.throwIfAborted();
        return { ...item, comparison };
      } catch (fallbackError) {
        signal?.throwIfAborted();
        if (!(fallbackError instanceof RepositoryError)) throw fallbackError;
        return { ...item, comparison: { unavailable: fallbackError.message } };
      }
    }
    return {
      ...item,
      comparison: {
        unavailable: error.message,
      },
    };
  }
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// GitHub normally omits comment counts and mergeability from list responses.
// One conditional metadata read supplies both, without loading files or commits.
async function githubListMetadata(
  item: PullSummary,
  row: QueueRow,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  cache?: CacheEntry,
) {
  const metadata = {
    hasConflicts: item.hasConflicts,
    countedComments: row.countedComments,
  };
  const needConflicts =
    item.hasConflicts === undefined &&
    !!item.headCommit &&
    item.comparison?.ahead !== 0 &&
    item.comparison?.behind !== 0;
  if (!needConflicts && metadata.countedComments !== undefined) return metadata;
  try {
    const { value } = await validatedRead(
      reader,
      new URL(`${root.href}/${item.number}`),
      async (data) => {
        const {
          item: detail,
          base,
          countedComments,
        } = await describeRow(data, true);
        return {
          number: detail.number,
          head: detail.headCommit,
          target: detail.target,
          base,
          conflicts: detail.hasConflicts,
          countedComments,
        };
      },
      signal,
      cache,
    );
    if (value.number !== item.number) return metadata;
    metadata.countedComments ??= value.countedComments;
    if (
      needConflicts &&
      value.head === item.headCommit &&
      value.target === item.target &&
      value.base === row.base &&
      value.conflicts !== undefined
    )
      metadata.hasConflicts = value.conflicts;
  } catch (error) {
    signal?.throwIfAborted();
    if (
      !(error instanceof RepositoryError) ||
      (needConflicts && error instanceof RepositoryAccessError)
    )
      throw error;
    // Missing optional metadata is not evidence that there are no comments.
  }
  return metadata;
}

export async function readPullPage(
  grant: RepositoryGrant,
  credentials: Credentials,
  page: number,
  {
    signal,
    rating,
    compare = true,
    cache,
  }: {
    signal?: AbortSignal;
    rating?: QueueRating;
    compare?: boolean;
    cache?: CacheScope;
  } = {},
): Promise<PullPage> {
  validatePage(page);
  signal?.throwIfAborted();
  const reader = repositoryReader(grant, credentials, signal);
  const { github, pullsUrl } = reader;
  const size = pullPageSize;
  const root = await pullsUrl();
  const endpoint = new URL(root);
  endpoint.search = new URLSearchParams(
    github
      ? { state: "open", per_page: String(size), page: String(page) }
      : {
          "api-version": "7.1",
          "searchCriteria.status": "active",
          $skip: String((page - 1) * size),
          $top: String(size + 1),
        },
  ).toString();
  const entry = (kind: string, key: number) =>
    cache && { scope: cache, repository: grant.url, kind, key: String(key) };
  const {
    value: { pageRows, extra },
    more,
  } = await validatedRead(
    reader,
    endpoint,
    async (data) => {
      const rows = github
        ? data
        : data && typeof data === "object" && "value" in data
          ? data.value
          : null;
      if (!Array.isArray(rows))
        throw new RepositoryError(
          "The provider did not return a pull request list.",
        );
      return {
        pageRows: await Promise.all(
          rows.slice(0, size).map((row) => describeRow(row, github)),
        ),
        extra: rows.length > size,
      };
    },
    signal,
    compare ? entry("queue-page-v3", page) : undefined,
  );
  const items: PullSummary[] = [];
  const feedback = pullFeedbackReader(reader, root, signal);
  let next = 0;
  async function worker() {
    while (next < pageRows.length) {
      const i = next++;
      const row = pageRows[i];
      if (!compare) {
        items[i] = rated(row, rating);
        continue;
      }
      const item = await compareRow(
        row,
        root,
        reader,
        signal,
        rating,
        entry("queue-comparison-v1", row.item.number),
      );
      const metadata = github
        ? await githubListMetadata(
            item,
            row,
            root,
            reader,
            signal,
            entry("queue-github-metadata-v1", item.number),
          )
        : { hasConflicts: item.hasConflicts, countedComments: undefined };
      items[i] = {
        ...item,
        hasConflicts: metadata.hasConflicts,
        ...(await feedback(
          item.number,
          row.approvers,
          metadata.countedComments,
        )),
      };
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(4, pageRows.length) }, worker),
  );
  signal?.throwIfAborted();
  return {
    items,
    more: github ? more : extra,
  };
}
