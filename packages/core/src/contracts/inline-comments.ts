export interface PullComment {
  id: string;
  parentId?: string;
  author: string;
  createdAt: string;
  body: string;
}

export interface InlineComment extends PullComment {
  path: string;
  side: "old" | "new";
  line: number;
}

export type FileComment =
  | InlineComment
  | (PullComment & { path: string; side?: never; line?: never });

export const maxInlineComments = 1000;

// Only the revision of a full, pinned PR comparison can identify both sides.
export function isInlineCommentRevision(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\["[0-9a-f]{40}","[0-9a-f]{40}"\]$/i.test(value)
  );
}

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length <= limit && !!value.trim();
}

function hasCommentFields(
  value: unknown,
  extraFields: number,
): value is PullComment {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    boundedText(value.id, 128) &&
    (!("parentId" in value) ||
      (boundedText(value.parentId, 128) && value.parentId !== value.id)) &&
    Object.keys(value).length ===
      4 + extraFields + Number("parentId" in value) &&
    "author" in value &&
    boundedText(value.author, 512) &&
    "createdAt" in value &&
    boundedText(value.createdAt, 64) &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    "body" in value &&
    boundedText(value.body, 65_536)
  );
}

export function isPullComment(value: unknown): value is PullComment {
  return hasCommentFields(value, 0);
}

function hasPath(
  value: unknown,
  extraFields: number,
): value is PullComment & { path: string } {
  return (
    hasCommentFields(value, 1 + extraFields) &&
    "path" in value &&
    boundedText(value.path, 4096) &&
    !value.path.includes("\0")
  );
}

export function isInlineComment(value: unknown): value is InlineComment {
  return (
    hasPath(value, 2) &&
    "side" in value &&
    (value.side === "old" || value.side === "new") &&
    "line" in value &&
    typeof value.line === "number" &&
    Number.isSafeInteger(value.line) &&
    value.line > 0
  );
}

export function isFileComment(value: unknown): value is FileComment {
  return hasPath(value, 0) || isInlineComment(value);
}

function commentList<T extends PullComment>(
  value: unknown,
  valid: (item: unknown) => item is T,
): value is T[] {
  if (!Array.isArray(value) || value.length > maxInlineComments) return false;
  const ids = new Set<string>();
  for (const comment of value) {
    if (!valid(comment) || ids.has(comment.id)) return false;
    ids.add(comment.id);
  }

  return true;
}

export function isInlineComments(value: unknown): value is FileComment[] {
  return commentList(value, isFileComment);
}

export function isPullComments(value: unknown): value is PullComment[] {
  return commentList(value, isPullComment);
}
