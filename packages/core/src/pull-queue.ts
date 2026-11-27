import type { Credentials } from "./contracts";
import {
  type PullPage,
  type PullSummary,
  pullPageSize,
  type QueueRating,
  queueItem,
  RepositoryError,
  type RepositoryGrant,
  repositoryReader,
  validatePage,
} from "./repositories";

type Reader = Pick<ReturnType<typeof repositoryReader>, "github" | "get">;

export async function readQueueItem(
  row: unknown,
  root: URL,
  { github, get }: Reader,
  signal?: AbortSignal,
  rating?: QueueRating,
): Promise<PullSummary> {
  signal?.throwIfAborted();
  const item = await queueItem(row, github, rating);
  // Azure's lastMergeSourceCommit can lag the live branch. For a fork, a
  // same-named branch in the target repository is not the PR source.
  const useSourceBranch =
    !github &&
    !(row && typeof row === "object" && Reflect.get(row, "forkSource"));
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
    const { data } = await get(url);
    signal?.throwIfAborted();
    if (data && typeof data === "object") {
      const ahead: unknown = Reflect.get(
        data,
        github ? "ahead_by" : "aheadCount",
      );
      const behind: unknown = Reflect.get(
        data,
        github ? "behind_by" : "behindCount",
      );
      if (isCount(ahead) && isCount(behind))
        return { ...item, comparison: { ahead, behind } };
    }
    return {
      ...item,
      comparison: {
        unavailable: "The provider did not return both commit counts.",
      },
    };
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    return {
      ...item,
      comparison: {
        unavailable: github
          ? "GitHub could not compare these branches. Private repositories need Contents: Read-only for commit counts."
          : "Azure DevOps could not compare these branches. Refresh to try again.",
      },
    };
  }
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export async function readPullPage(
  grant: RepositoryGrant,
  credentials: Credentials,
  page: number,
  {
    signal,
    rating,
    compare = true,
  }: { signal?: AbortSignal; rating?: QueueRating; compare?: boolean } = {},
): Promise<PullPage> {
  validatePage(page);
  const reader = repositoryReader(grant, credentials, signal);
  const { github, get, pullsUrl } = reader;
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
  const { data, headers } = await get(endpoint);
  const rows = github
    ? data
    : data && typeof data === "object" && "value" in data
      ? data.value
      : null;
  if (!Array.isArray(rows))
    throw new RepositoryError(
      "The provider did not return a pull request list.",
    );
  const pageRows = rows.slice(0, size);
  const items: PullSummary[] = [];
  let next = 0;
  async function worker() {
    while (next < pageRows.length) {
      const i = next++;
      items[i] = compare
        ? await readQueueItem(pageRows[i], root, reader, signal, rating)
        : await queueItem(pageRows[i], github, rating);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(4, pageRows.length) }, worker),
  );
  return {
    items,
    more: github
      ? (headers.get("link") ?? "").includes('rel="next"')
      : rows.length > size,
  };
}
