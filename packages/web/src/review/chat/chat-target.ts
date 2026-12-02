import type {
  LineChatSelection,
  ReviewChatSummary,
} from "@workspace/core/contracts";

export type ChatTarget =
  | { id?: string; lines?: LineChatSelection }
  | { file: string | undefined; reviewId?: string };

// The list is newest first. A file review can survive a new head, but a line
// selection is only meaningful on the PR revision that supplied the diff.
export function fileConversation(
  threads: readonly ReviewChatSummary[],
  file: string,
  reviewId: string | undefined,
  revision: string | undefined,
) {
  return (
    threads.find((item) =>
      item.lineRevision
        ? item.lineRevision === revision && item.filePath === file
        : item.id === reviewId,
    )?.id ?? reviewId
  );
}
