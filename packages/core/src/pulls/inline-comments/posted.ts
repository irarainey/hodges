import { isPullComment } from "../../contracts/inline-comments";
import { isRecord } from "../context";

export function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function gitlabNote(row: unknown, rootId: unknown) {
  if (
    !isRecord(row) ||
    row.system === true ||
    !positive(row.id) ||
    !isRecord(row.author)
  )
    return;
  const comment = {
    id: String(row.id),
    ...(positive(rootId) && row.id !== rootId && { parentId: String(rootId) }),
    author: row.author.name || row.author.username,
    createdAt: row.created_at,
    body: row.body,
  };
  if (isPullComment(comment)) return comment;
}

export function* azureThreadComments(thread: Record<string, unknown>) {
  if (
    thread.isDeleted ||
    !positive(thread.id) ||
    !Array.isArray(thread.comments)
  )
    return;
  for (const row of thread.comments) {
    if (
      !isRecord(row) ||
      row.isDeleted ||
      row.commentType !== "text" ||
      !positive(row.id) ||
      !isRecord(row.author)
    )
      continue;
    const comment = {
      id: `${thread.id}:${row.id}`,
      ...(positive(row.parentCommentId) && {
        parentId: `${thread.id}:${row.parentCommentId}`,
      }),
      author: row.author.displayName,
      createdAt: row.publishedDate,
      body: row.content,
    };
    if (isPullComment(comment)) yield comment;
  }
}
