import { recordHandledException } from "../../observability/host-diagnostics";
import {
  type CacheEntry,
  type Reader,
  validatedRead,
} from "../../repository/conditional-read";
import { RepositoryError } from "../../repository/errors";
import { isGitObjectId } from "../../repository/object-id";
import { commitTime } from "../commit-time";
import { isRecord } from "../context";
import { latestIteration } from "../revision";
import { type QueueRating, queueReview } from "./item";
import type { QueueRow } from "./row";

export async function rated(
  row: QueueRow,
  root: URL,
  reader: Reader,
  signal?: AbortSignal,
  rating?: QueueRating,
  cache?: CacheEntry,
  includeCommitTime = false,
) {
  const report = rating?.(row.item.number, row.stamp);
  const checkReview =
    report && report !== "partial" && isGitObjectId(report.reviewedHead);
  const needTime =
    includeCommitTime && !reader.gitlab && row.item.updatedAt === undefined;
  let head = row.item.headCommit;
  let headCommittedAt: number | undefined;
  try {
    if (
      !reader.github &&
      !reader.gitlab &&
      !row.iterationsDisabled &&
      (checkReview || needTime)
    ) {
      // Merge metadata can lag the source iteration. Never date a new head
      // from the previous merge, or mark a review stale on that basis.
      if (checkReview) head = undefined;
      const url = new URL(
        `${root.href}/${row.item.number}/iterations?api-version=7.1`,
      );
      const { value } = await validatedRead(
        reader,
        url,
        latestIteration,
        signal,
        cache && { ...cache, kind: "queue-source-iteration-v2" },
      );
      head = isGitObjectId(value.after) ? value.after : undefined;
      if (needTime && head) headCommittedAt = value.committedAt;
    }
    if (needTime && isGitObjectId(head)) {
      if (head === row.item.headCommit)
        headCommittedAt ??= row.sourceCommittedAt;
      if (headCommittedAt === undefined) {
        const url = new URL(
          reader.github ? `git/commits/${head}` : `commits/${head}`,
          root,
        );
        if (!reader.github) url.searchParams.set("api-version", "7.1");
        const { value } = await validatedRead(
          reader,
          url,
          (data) => {
            if (
              !isRecord(data) ||
              data[reader.github ? "sha" : "commitId"] !== head
            )
              throw new RepositoryError(
                "The provider did not return the requested head commit.",
              );
            return commitTime(data);
          },
          signal,
          cache && { ...cache, kind: "queue-head-time-v1" },
        );
        headCommittedAt = value;
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError) || error.status === 401)
      throw error;
    recordHandledException("pull-metadata", error);
  }
  return {
    ...row.item,
    headCommit: head,
    ...(headCommittedAt !== undefined && { headCommittedAt }),
    ...queueReview(report, head),
  };
}
