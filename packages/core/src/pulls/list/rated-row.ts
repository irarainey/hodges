import { recordHandledException } from "../../observability/host-diagnostics";
import {
  type CacheEntry,
  type Reader,
  validatedRead,
} from "../../repository/conditional-read";
import { RepositoryError } from "../../repository/errors";
import { gitlabCommitUrl } from "../../repository/gitlab-urls";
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
  includeMetadata = false,
) {
  const report = rating?.(row.item.number, row.stamp);
  const checkReview =
    report && report !== "partial" && isGitObjectId(report.reviewedHead);
  const needTime =
    includeMetadata && !reader.gitlab && row.item.updatedAt === undefined;
  let head = row.item.headCommit;
  let fileBase = row.base;
  let headCommittedAt: number | undefined;
  const coverage =
    report && report !== "partial" && !report.previous
      ? report.coverage
      : undefined;
  const fileLevel =
    report &&
    report !== "partial" &&
    !report.previous &&
    report.fileReviewLevel;
  let canShowFileLevel =
    reader.github && !!coverage && !coverage.contextualFiles;
  try {
    if (
      !reader.github &&
      !reader.gitlab &&
      !row.iterationsDisabled &&
      (checkReview || includeMetadata)
    ) {
      // Merge metadata can lag the source iteration. Never date a new head
      // from the previous merge, or mark a review stale on that basis.
      head = undefined;
      const url = new URL(
        `${root.href}/${row.item.number}/iterations?api-version=7.1`,
      );
      const { value } = await validatedRead(
        reader,
        url,
        (data) => latestIteration(data),
        signal,
        cache && { ...cache, kind: "queue-source-iteration-v2" },
      );
      head = isGitObjectId(value.after) ? value.after : undefined;
      if (isGitObjectId(value.before)) fileBase = value.before;
      if (needTime && head) headCommittedAt = value.committedAt;
    }
    if (isGitObjectId(head)) {
      if (needTime && head === row.item.headCommit)
        headCommittedAt ??= row.sourceCommittedAt;
      if (
        (needTime && headCommittedAt === undefined) ||
        (!canShowFileLevel &&
          fileLevel &&
          checkReview &&
          head.toLowerCase() === report.reviewedHead?.toLowerCase())
      ) {
        const url = reader.gitlab
          ? gitlabCommitUrl(root, head)
          : new URL(
              reader.github ? `git/commits/${head}` : `commits/${head}`,
              root,
            );
        if (!reader.github && !reader.gitlab)
          url.searchParams.set("api-version", "7.1");
        const { value } = await validatedRead(
          reader,
          url,
          (data) => {
            if (
              !isRecord(data) ||
              data[
                reader.github ? "sha" : reader.gitlab ? "id" : "commitId"
              ] !== head
            )
              throw new RepositoryError(
                "The provider did not return the requested head commit.",
              );
            return { committedAt: commitTime(data) };
          },
          signal,
          cache && { ...cache, kind: "queue-head-metadata-v2" },
        );
        canShowFileLevel = true;
        if (needTime) headCommittedAt = value.committedAt;
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError) || error.status === 401)
      throw error;
    recordHandledException("pull-metadata", error);
  }
  const item = {
    ...row.item,
    headCommit: head,
    ...(headCommittedAt !== undefined && { headCommittedAt }),
    ...queueReview(report, head),
    ...(canShowFileLevel &&
      fileLevel &&
      checkReview &&
      report.reviewedHead?.toLowerCase() === head?.toLowerCase() && {
        fileReviewLevel: fileLevel,
      }),
  };
  return { item, fileBase };
}
