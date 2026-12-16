export interface PullComment {
  id: string;
  parentId?: string;
  status?: "open" | "resolved" | "closed";
  author: string;
  createdAt: string;
  body: string;
}

export interface InlineComment extends PullComment {
  path: string;
  side: "old" | "new";
  line: number;
  earlierVersion?: true;
}

interface ReportedLocation {
  side: "old" | "new";
  line: number;
  iteration?: number;
}

export type FileComment =
  | InlineComment
  | (PullComment & {
      path: string;
      side?: never;
      line?: never;
      unplaced?: true;
      reported?: ReportedLocation;
    });

export const maxInlineComments = 1000;

export { isComparisonRevision as isInlineCommentRevision } from "../repository/object-id";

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
    (!("status" in value) ||
      value.status === "open" ||
      value.status === "resolved" ||
      value.status === "closed") &&
    Object.keys(value).length ===
      4 +
        extraFields +
        Number("parentId" in value) +
        Number("status" in value) &&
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

function hasLine(value: object) {
  return (
    "side" in value &&
    (value.side === "old" || value.side === "new") &&
    "line" in value &&
    typeof value.line === "number" &&
    Number.isSafeInteger(value.line) &&
    value.line > 0
  );
}

export function isInlineComment(value: unknown): value is InlineComment {
  return (
    (hasPath(value, 2) ||
      (hasPath(value, 3) &&
        "earlierVersion" in value &&
        value.earlierVersion === true)) &&
    hasLine(value)
  );
}

function isReportedLocation(value: unknown): value is ReportedLocation {
  return (
    !!value &&
    typeof value === "object" &&
    hasLine(value) &&
    Object.keys(value).length === 2 + Number("iteration" in value) &&
    (!("iteration" in value) ||
      (typeof value.iteration === "number" &&
        Number.isSafeInteger(value.iteration) &&
        value.iteration > 0))
  );
}

export function isFileComment(value: unknown): value is FileComment {
  return (
    hasPath(value, 0) ||
    ((hasPath(value, 1) ||
      (hasPath(value, 2) &&
        "reported" in value &&
        isReportedLocation(value.reported))) &&
      "unplaced" in value &&
      value.unplaced === true) ||
    isInlineComment(value)
  );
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
