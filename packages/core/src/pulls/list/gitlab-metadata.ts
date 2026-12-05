import { recordHandledException } from "../../observability/host-diagnostics";
import {
  type CacheEntry,
  type Reader,
  validatedRead,
} from "../../repository/conditional-read";
import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import { isRecord } from "../context";
import { githubLastPage, hasNextPage } from "../pagination";
import { mergeConflicts, type PullSummary } from "./item";

function decimal(value: string | null) {
  if (!value || !/^\d+$/u.test(value)) return;
  const count = Number(value);
  if (Number.isSafeInteger(count)) return count;
}

export function gitlabChangedFiles(raw: unknown) {
  if (typeof raw !== "string") return;
  const truncated = raw.endsWith("+");
  const count = decimal(truncated ? raw.slice(0, -1) : raw);
  if (count !== undefined) return { count, truncated };
}

async function optional<T>(read: () => Promise<T>, signal?: AbortSignal) {
  try {
    signal?.throwIfAborted();
    const value = await read();
    signal?.throwIfAborted();
    return value;
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    recordHandledException("pull-metadata", error);
  }
}

// MR-relative resources work for forks without reading another project's
// branch or downloading patches. Request one commit: GitLab reports the total
// in its pagination headers. Don't infer a total from an incomplete page.
export async function gitlabComparison(
  item: PullSummary,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  cache?: CacheEntry,
): Promise<PullSummary> {
  const unavailable =
    "GitLab did not return both commit counts for this merge request.";
  if (!isGitObjectId(item.headCommit))
    return { ...item, comparison: { unavailable } };
  const mr = `${root.href}/${item.number}`;
  const [detail, ahead] = await Promise.all([
    optional(async () => {
      const { value } = await validatedRead(
        reader,
        new URL(`${mr}?include_diverged_commits_count=true`),
        (raw) => {
          if (
            !isRecord(raw) ||
            typeof raw.iid !== "number" ||
            !isGitObjectId(raw.sha) ||
            typeof raw.target_branch !== "string"
          )
            return;
          const behind = raw.diverged_commits_count;
          return {
            number: raw.iid,
            head: raw.sha,
            target: raw.target_branch,
            behind:
              typeof behind === "number" &&
              Number.isSafeInteger(behind) &&
              behind >= 0
                ? behind
                : undefined,
            changedFiles: gitlabChangedFiles(raw.changes_count),
            hasConflicts: mergeConflicts(raw, false, true),
          };
        },
        signal,
        cache,
      );
      return value;
    }, signal),
    optional(async () => {
      const { data, headers } = await reader.get(
        new URL(`${mr}/commits?per_page=1`),
      );
      if (
        !Array.isArray(data) ||
        data.length > 1 ||
        data.some((commit) => !isRecord(commit) || !isGitObjectId(commit.id))
      )
        return;
      const count =
        decimal(headers.get("x-total")) ??
        decimal(headers.get("x-total-pages")) ??
        githubLastPage(headers.get("link") ?? "");
      const more = hasNextPage(headers, true);
      if (Number.isSafeInteger(count)) {
        if (data.length === Math.min(1, count) && (!more || count > 1))
          return count;
        return;
      }
      if (!more) return data.length;
    }, signal),
  ]);
  if (
    !detail ||
    detail.number !== item.number ||
    detail.head !== item.headCommit ||
    detail.target !== item.target
  )
    return { ...item, comparison: { unavailable } };
  const { behind } = detail;
  return {
    ...item,
    changedFiles: detail.changedFiles ?? item.changedFiles,
    hasConflicts: detail.hasConflicts ?? item.hasConflicts,
    comparison:
      ahead !== undefined && behind !== undefined
        ? { ahead, behind }
        : { ahead, behind, unavailable },
  };
}
