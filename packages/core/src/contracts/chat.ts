import type { FileSelection } from "../diff/patch";

export interface ReviewChatTurn {
  question: string;
  answer: string;
}

export function isReviewChatId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(value)
  );
}

export interface ReviewChatSummary {
  id: string;
  label: string;
  commit?: string;
  lineRevision?: string;
  filePath?: string;
  updatedAt: number;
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
  | { action: "lines"; selection: LineChatSelection; model?: string }
  | { action: "read"; id: string }
  | { action: "ask"; id: string; question: string; expectedTurns: number };

// null starts a retry: discard the preceding attempt's partial text.
export type ChatDelta = string | null;

export interface ReviewChatResult {
  threads?: ReviewChatSummary[];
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
