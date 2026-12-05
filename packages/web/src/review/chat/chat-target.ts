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

export {
  fileConversation,
  isCurrentConversation,
  resumeConversation,
} from "@workspace/core/contracts";
