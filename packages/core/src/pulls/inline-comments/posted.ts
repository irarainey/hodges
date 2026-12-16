import {
  isPullComment,
  type PullComment,
} from "../../contracts/inline-comments";
import { isRecord } from "../context";

export function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function gitlabStatus(note: Record<string, unknown>): PullComment["status"] {
  if (note.resolvable === false || typeof note.resolved !== "boolean") return;
  return note.resolved ? "resolved" : "open";
}

export function gitlabNote(row: unknown, root: Record<string, unknown>) {
  if (
    !isRecord(row) ||
    row.system === true ||
    !positive(row.id) ||
    !isRecord(row.author)
  )
    return;
  const status = gitlabStatus(root) ?? gitlabStatus(row);
  const comment = {
    id: String(row.id),
    ...(positive(root.id) &&
      row.id !== root.id && { parentId: String(root.id) }),
    ...(status && { status }),
    author: row.author.name || row.author.username,
    createdAt: row.created_at,
    body: row.body,
  };
  if (isPullComment(comment)) return comment;
}

function azureStatus(status: unknown): PullComment["status"] {
  switch (status) {
    case "active":
    case "pending":
    case 1:
    case 6:
      return "open";
    case "fixed":
    case "wontFix":
    case "byDesign":
    case 2:
    case 3:
    case 5:
      return "resolved";
    case "closed":
    case 4:
      return "closed";
  }
}

export function* azureThreadComments(thread: Record<string, unknown>) {
  if (
    thread.isDeleted ||
    !positive(thread.id) ||
    !Array.isArray(thread.comments)
  )
    return;
  const status = azureStatus(thread.status);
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
      ...(status && { status }),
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
