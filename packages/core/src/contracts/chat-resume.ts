import type { ReviewChatSummary } from "./chat";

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
  const last = threads.find((item) => item.id === lastId);
  if (
    lastId &&
    (last ? isCurrentConversation(last, ids, revision) : ids.has(lastId))
  )
    return lastId;
  return threads.find((item) => isCurrentConversation(item, ids, revision))?.id;
}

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
