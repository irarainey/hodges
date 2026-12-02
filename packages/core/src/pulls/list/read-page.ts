import type { CacheScope } from "../../cache/sqlite-store";
import type { Credentials } from "../../contracts/account";
import { recordHandledException } from "../../observability/host-diagnostics";
import type { RepositoryGrant } from "../../repository/address";
import {
  type CacheEntry,
  type Reader,
  validatedRead,
} from "../../repository/conditional-read";
import {
  RepositoryAccessError,
  RepositoryError,
} from "../../repository/errors";
import { repositoryReader } from "../../repository/reader";
import { pullFeedbackReader } from "../feedback";
import { compareRow, rated } from "./branch-comparison";
import {
  azureDescriptionVersion,
  type PullPage,
  type PullSummary,
  pullPageSize,
  type QueueRating,
  validatePage,
} from "./item";
import { describeRow, type QueueRow } from "./row";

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
    pullFeedbackReader(
      reader,
      root,
      signal,
    )(described.item.number, described.countedComments),
  ]);
  return {
    ...item,
    ...feedback,
    ...(!reader.github && {
      descriptionVersion: await azureDescriptionVersion(row.description),
    }),
  };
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
    recordHandledException("pull-metadata", error);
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
    compare ? entry("queue-page-v6", page) : undefined,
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
            entry("queue-github-metadata-v2", item.number),
          )
        : { hasConflicts: item.hasConflicts, countedComments: undefined };
      items[i] = {
        ...item,
        hasConflicts: metadata.hasConflicts,
        ...(await feedback(item.number, metadata.countedComments)),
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

export { githubLastPage } from "../pagination";
