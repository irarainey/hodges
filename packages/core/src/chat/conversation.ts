import type {
  ReviewChatResult,
  ReviewChatSummary,
  ReviewChatTurn,
} from "../contracts/chat";
import type { ReviewReport } from "../contracts/reports";
import { isGitObjectId } from "../repository/object-id";

export interface ChatContext {
  label: string;
  head?: string;
  needsContents: boolean;
  evidence: object;
  legacyFile?: { path: string; fingerprint: string; revision?: string };
}

export type StoredChat = ChatContext &
  (
    | {
        report: ReviewReport;
        lineRevision?: never;
      }
    | {
        lineRevision: string;
        model?: string;
        report?: never;
      }
  ) & {
    updatedAt: number;
    turns: ReviewChatTurn[];
  };

export const chatKind = (number: number) =>
  JSON.stringify(["review-chat", number]);

export const indexKind = (number: number) =>
  JSON.stringify(["chat-history", number]);

export function summary(id: string, chat: StoredChat): ReviewChatSummary {
  return {
    id,
    label: chat.label,
    updatedAt: chat.updatedAt,
    lineRevision: chat.lineRevision,
    ...(isGitObjectId(chat.head) &&
      chat.label === `Commit ${chat.head.slice(0, 8)}` && {
        commit: chat.head,
      }),
  };
}

export function view(id: string, chat: StoredChat): ReviewChatResult {
  return {
    thread: {
      ...summary(id, chat),
      reviewSummary: chat.report?.summary ?? `Selected lines: ${chat.label}`,
      head: chat.head,
      turns: chat.turns,
    },
  };
}
