import { commitTime } from "../commit-time";
import { isRecord } from "../context";
import { githubCountedComments, pullAuthorId } from "../feedback";
import { queueItem, queueStamp } from "./item";

export async function describeRow(row: unknown, github: boolean) {
  const item = await queueItem(row, github);
  const base =
    row &&
    typeof row === "object" &&
    (github
      ? Reflect.get(row, "base")?.sha
      : Reflect.get(row, "lastMergeTargetCommit")?.commitId);
  const fileCount =
    github &&
    row &&
    typeof row === "object" &&
    Reflect.get(row, "changed_files");
  if (isCount(fileCount))
    item.changedFiles = { count: fileCount, truncated: false };
  const commits = row && typeof row === "object" && Reflect.get(row, "commits");
  return {
    item,
    sourceCommittedAt:
      !github && isRecord(row)
        ? commitTime(row.lastMergeSourceCommit)
        : undefined,
    authorId: pullAuthorId(row, github),
    iterationsDisabled:
      !github &&
      !!row &&
      typeof row === "object" &&
      Reflect.get(row, "supportsIterations") === false,
    stamp: queueStamp(row, github),
    base: typeof base === "string" ? base : undefined,
    commits: isCount(commits) ? commits : undefined,
    countedComments: github ? githubCountedComments(row) : undefined,
    useSourceBranch:
      !github &&
      !(row && typeof row === "object" && Reflect.get(row, "forkSource")),
  };
}

export type QueueRow = Awaited<ReturnType<typeof describeRow>>;

export function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
