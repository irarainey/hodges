import type { PullComment } from "@workspace/core/contracts";

export function threadComments<T extends PullComment>(comments: readonly T[]) {
  const ids = new Set(comments.map(({ id }) => id));
  const roots: T[] = [];
  const children = new Map<string, T[]>();
  for (const comment of comments) {
    const parent = comment.parentId;
    if (!parent || !ids.has(parent)) roots.push(comment);
    else {
      const replies = children.get(parent);
      if (replies) replies.push(comment);
      else children.set(parent, [comment]);
    }
  }

  type Row = { comment: T; depth: number; replyTo?: string };
  const rows: Row[] = [];
  const seen = new Set<string>();
  // A missing parent or a malformed cycle must not hide a posted comment.
  for (const root of [...roots, ...comments]) {
    if (seen.has(root.id)) continue;
    const stack: Row[] = [{ comment: root, depth: 0 }];
    while (stack.length) {
      const row = stack.pop();
      if (!row || seen.has(row.comment.id)) continue;
      seen.add(row.comment.id);
      rows.push(row);
      const replies = children.get(row.comment.id) ?? [];
      for (let i = replies.length - 1; i >= 0; i--) {
        stack.push({
          comment: replies[i],
          depth: row.depth + 1,
          replyTo: row.comment.author,
        });
      }
    }
  }
  return rows;
}
