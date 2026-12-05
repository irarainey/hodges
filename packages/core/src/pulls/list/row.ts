import { commitTime } from "../commit-time";
import { isRecord } from "../context";
import { pullAuthorId, pullCountedComments } from "../feedback";
import { gitlabChangedFiles } from "./gitlab-metadata";
import { queueItem, queueStamp } from "./item";

export async function describeRow(
  row: unknown,
  github: boolean,
  gitlab = false,
) {
  const item = await queueItem(row, github, undefined, gitlab);
  const base =
    row &&
    typeof row === "object" &&
    (github
      ? Reflect.get(row, "base")?.sha
      : Reflect.get(row, "lastMergeTargetCommit")?.commitId);
  const fileCount = github && isRecord(row) && row.changed_files;
  if (isCount(fileCount))
    item.changedFiles = { count: fileCount, truncated: false };
  if (gitlab && isRecord(row))
    item.changedFiles = gitlabChangedFiles(row.changes_count);
  const commits = row && typeof row === "object" && Reflect.get(row, "commits");
  const azure = !github && !gitlab && isRecord(row);
  return {
    item,
    sourceCommittedAt: azure
      ? commitTime(row.lastMergeSourceCommit)
      : undefined,
    authorId: pullAuthorId(row, github, gitlab),
    iterationsDisabled: azure && row.supportsIterations === false,
    stamp: queueStamp(row, github),
    base: typeof base === "string" ? base : undefined,
    commits: isCount(commits) ? commits : undefined,
    countedComments: pullCountedComments(row, { github, gitlab }),
    useSourceBranch: azure && !row.forkSource,
  };
}

export type QueueRow = Awaited<ReturnType<typeof describeRow>>;

export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
