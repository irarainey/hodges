import type {
  LineChatSelection,
  ReviewChatSummary,
} from "@workspace/core/contracts";

export type ChatTarget =
  | { id?: string; lines?: LineChatSelection }
  | { file: string | undefined; reviewId?: string };

export function conversationName(thread: ReviewChatSummary, current: boolean) {
  return (
    thread.title ??
    (thread.label === "PR review"
      ? current
        ? "Asking Hodges..."
        : "Overview conversation"
      : thread.label)
  );
}

export function isCurrentConversation(
  thread: ReviewChatSummary,
  ids?: ReadonlySet<string>,
  revision?: string,
) {
  return (
    !thread.archived &&
    (thread.lineRevision
      ? thread.lineRevision === revision
      : !!ids?.has(thread.id))
  );
}

export function resumeConversation(
  threads: readonly ReviewChatSummary[],
  lastId: string | undefined,
  ids: ReadonlySet<string>,
  revision?: string,
) {
  // A review opened for its first question may not have an index entry yet.
  const last = threads.find((item) => item.id === lastId);
  if (
    lastId &&
    (last ? isCurrentConversation(last, ids, revision) : ids.has(lastId))
  )
    return lastId;
  return threads.find((item) => isCurrentConversation(item, ids, revision))?.id;
}

// The list is newest first. A file review can survive a new head, but a line
// selection is only meaningful on the PR revision that supplied the diff.
export function fileConversation(
  threads: readonly ReviewChatSummary[],
  file: string,
  reviewId: string | undefined,
  revision: string | undefined,
  lastId?: string,
) {
  const matches = (item: ReviewChatSummary) =>
    !item.archived &&
    (item.lineRevision
      ? item.lineRevision === revision && item.filePath === file
      : item.id === reviewId);
  if (
    lastId &&
    (lastId === reviewId ||
      threads.some((item) => item.id === lastId && matches(item)))
  )
    return lastId;
  return threads.find(matches)?.id ?? reviewId;
}
