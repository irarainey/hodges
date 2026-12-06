import { recordHandledException } from "../../observability/host-diagnostics";
import {
  type CacheEntry,
  type Reader,
  validatedRead,
} from "../../repository/conditional-read";
import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import { githubLastPage } from "../pagination";
import { azureFileCount } from "./azure-file-count";
import { gitlabComparison } from "./gitlab-metadata";
import type { PullSummary, QueueRating } from "./item";
import { rated } from "./rated-row";
import { isCount, type QueueRow } from "./row";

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
    isGitObjectId(sha) &&
    Array.isArray(parents) &&
    parents.some((parent) => parent?.sha === sha)
      ? 0
      : undefined;
  return ahead !== undefined && behind !== undefined
    ? { ahead, behind }
    : { ahead, behind, unavailable };
}

export async function compareRow(
  row: QueueRow,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  rating?: QueueRating,
  cache?: CacheEntry,
): Promise<PullSummary> {
  signal?.throwIfAborted();
  const { item, fileBase } = await rated(
    row,
    root,
    reader,
    signal,
    rating,
    cache,
    true,
  );
  const comparison = compareBranches(row, item, root, reader, signal, cache);
  if (reader.github || reader.gitlab) return comparison;
  const [compared, changedFiles] = await Promise.all([
    comparison,
    azureFileCount(fileBase, item.headCommit, root, reader, signal, cache),
  ]);
  return { ...compared, changedFiles };
}

async function compareBranches(
  row: QueueRow,
  item: PullSummary,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  cache?: CacheEntry,
): Promise<PullSummary> {
  const { github, get } = reader;
  if (reader.gitlab) return gitlabComparison(item, root, reader, signal, cache);
  // Azure's lastMergeSourceCommit can lag the live branch. For a fork, a
  // same-named branch in the target repository is not the PR source.
  const { useSourceBranch } = row;
  const head = useSourceBranch ? item.source : item.headCommit;
  if (!head || (!useSourceBranch && !isGitObjectId(head)) || !item.target)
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
    recordHandledException("branch-comparison", error);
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
        recordHandledException("branch-comparison", fallbackError);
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
