import type { FileSelection } from "../diff/patch";

export interface ReviewChatTurn {
  question: string;
  answer: string;
}

export const conversationTitleLimit = 64;
// Keep a resume hint comfortably inside the hosted chat body limit. Larger
// workspaces can still resolve the current thread from the history list.
export const maxResumeIds = 192;

export function isReviewChatId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(value)
  );
}

export interface ReviewChatSummary {
  id: string;
  archived?: true;
  title?: string;
  label: string;
  commit?: string;
  lineRevision?: string;
  filePath?: string;
  updatedAt: number;
}

export function needsConversationTitle(
  thread: Pick<
    ReviewChatSummary,
    "archived" | "title" | "label" | "filePath" | "lineRevision"
  > & { turns: ReviewChatTurn[] },
) {
  return (
    !thread.archived &&
    !thread.title &&
    thread.turns.length > 0 &&
    !!(
      thread.filePath ||
      thread.lineRevision ||
      thread.label.startsWith("File: ") ||
      thread.label === "PR review" ||
      thread.label === "Branch review"
    )
  );
}

export interface LineChatSelection extends FileSelection {
  revision: string;
  // Unified ranges use patch row indices; split ranges use source line numbers.
  side: "unified" | "before" | "after";
  start: number;
  end: number;
}

export type ReviewChatRequest =
  | { action: "list" }
  | { action: "resume"; ids: string[]; revision?: string; file?: string }
  | { action: "lines"; selection: LineChatSelection; model?: string }
  | { action: "read"; id: string }
  | { action: "deleteArchive"; id: string }
  | { action: "deleteHistory"; id: string; expectedUpdatedAt: number }
  | { action: "nameConversation"; id: string; expectedUpdatedAt: number }
  | { action: "restart"; id: string; expectedUpdatedAt: number }
  | {
      action: "ask";
      id: string;
      question: string;
      expectedTurns: number;
      expectedUpdatedAt?: number;
    };

// null starts a retry: discard the preceding attempt's partial text.
export type ChatDelta = string | null;

export interface ReviewChatResult {
  namedId?: string;
  deletedId?: string;
  threads?: ReviewChatSummary[];
  lastId?: string;
  thread?: ReviewChatSummary & {
    turns: ReviewChatTurn[];
    reviewSummary: string;
    head?: string;
  };
}

export interface ReviewChatInput {
  evidence: object;
  recentTurns: ReviewChatTurn[];
  question: string;
}
