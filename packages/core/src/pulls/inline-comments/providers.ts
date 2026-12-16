import {
  type InlineComment,
  isFileComment,
} from "../../contracts/inline-comments";
import { isRecord } from "../context";
import { gitlabNote, positive } from "./posted";

type Anchor = Pick<InlineComment, "path" | "side" | "line"> | { path: string };

function anchor(
  path: unknown,
  side: InlineComment["side"],
  line: unknown,
): Anchor | undefined {
  if (typeof path === "string" && positive(line)) return { path, side, line };
}

function comment(
  position: Anchor,
  id: string,
  author: unknown,
  createdAt: unknown,
  body: unknown,
  replyTo: unknown,
) {
  const result = {
    ...position,
    id,
    author,
    createdAt,
    body,
    ...(positive(replyTo) && { parentId: String(replyTo) }),
  };
  if (isFileComment(result)) return result;
}

export function githubPositions(head: string) {
  const roots = new Map<number, Anchor>();
  return function* (rows: unknown[]) {
    for (const row of rows) {
      if (!isRecord(row) || !positive(row.id)) continue;
      const file = row.subject_type === "file";
      if (
        (!file && row.subject_type != null && row.subject_type !== "line") ||
        (row.commit_id != null && row.commit_id !== head) ||
        (!file && row.position === null)
      )
        continue;
      const position =
        file && row.commit_id === head && typeof row.path === "string"
          ? { path: row.path }
          : row.commit_id === head &&
              (row.side === "RIGHT" || row.side === "LEFT")
            ? anchor(row.path, row.side === "RIGHT" ? "new" : "old", row.line)
            : undefined;
      // The list is ordered by creation time. A reply with no line can use its
      // current parent, never original_line or a legacy diff offset.
      const parent =
        positive(row.in_reply_to_id) && roots.get(row.in_reply_to_id);
      const current =
        position ??
        (parent &&
        row.line === undefined &&
        row.side === undefined &&
        (row.path === undefined || row.path === parent.path)
          ? parent
          : undefined);
      if (!current) continue;
      if (row.in_reply_to_id == null) roots.set(row.id, current);
      const result = comment(
        current,
        String(row.id),
        isRecord(row.user) && row.user.login,
        row.created_at,
        row.body,
        row.in_reply_to_id,
      );
      if (result) yield result;
    }
  };
}

function gitlabPosition(position: unknown, refs: Record<string, unknown>) {
  if (
    !isRecord(position) ||
    position.head_sha !== refs.head_sha ||
    position.base_sha !== refs.base_sha ||
    (refs.start_sha != null && position.start_sha !== refs.start_sha)
  )
    return;
  if (
    position.position_type === "file" &&
    typeof position.new_path === "string"
  )
    return { path: position.new_path };
  if (position.position_type !== "text") return;
  // new_path identifies the current file even for an old-side rename comment.
  return position.new_line == null
    ? anchor(position.new_path ?? position.old_path, "old", position.old_line)
    : anchor(position.new_path, "new", position.new_line);
}

export function* gitlabComments(
  rows: unknown[],
  refs: Record<string, unknown>,
) {
  for (const discussion of rows) {
    if (!isRecord(discussion) || !Array.isArray(discussion.notes)) continue;
    const [root] = discussion.notes;
    if (!isRecord(root) || root.type !== "DiffNote" || root.system === true)
      continue;
    const current = gitlabPosition(root.position, refs);
    for (const note of discussion.notes) {
      if (!isRecord(note)) continue;
      const position =
        note.position == null ? current : gitlabPosition(note.position, refs);
      if (!position) continue;
      const posted = gitlabNote(note, root.id);
      const result = posted && { ...posted, ...position };
      if (isFileComment(result)) yield result;
    }
  }
}
