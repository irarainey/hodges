import type { BranchComparison } from "../contracts/branches";
import type {
  ReviewChatResult,
  ReviewChatSummary,
  ReviewChatTurn,
} from "../contracts/chat";
import type { ReviewReport } from "../contracts/reports";
import { isGitObjectId } from "../repository/object-id";

export interface ChatContext {
  label: string;
  filePath?: string;
  head?: string;
  needsContents: boolean;
  evidence: object;
  branchSource?: Pick<
    BranchComparison,
    "base" | "head" | "defaultBranch" | "revision"
  > & { witness: string; deferred?: [string, string][] };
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
        githubPullPatch?: true;
        model?: string;
        report?: never;
      }
  ) & {
    archived?: true;
    title?: string;
    updatedAt: number;
    turns: ReviewChatTurn[];
  };

export const chatKind = (subject: number | string) =>
  JSON.stringify(["review-chat", subject]);

export const indexKind = (subject: number | string) =>
  JSON.stringify(["chat-history", subject]);

export function restoreSummary(
  thread: ReviewChatSummary,
  read: () => StoredChat | undefined,
): ReviewChatSummary {
  if (thread.filePath || thread.commit) return thread;
  if (thread.lineRevision) {
    // The label of a before-side selection may use the pre-rename path.
    const chat = read();
    return chat ? summary(thread.id, chat) : thread;
  }
  if (thread.label.startsWith("File: "))
    return { ...thread, filePath: thread.label.slice("File: ".length) };
  if (/^Commit [a-f0-9]{8}$/i.test(thread.label)) {
    const commit = read()?.head;
    if (isGitObjectId(commit)) return { ...thread, commit };
  }
  return thread;
}

export function summary(id: string, chat: StoredChat): ReviewChatSummary {
  return {
    id,
    ...(chat.archived && { archived: true }),
    ...(chat.title && { title: chat.title }),
    label: chat.label,
    filePath: chat.filePath ?? chat.legacyFile?.path,
    updatedAt: chat.updatedAt,
    lineRevision: chat.lineRevision,
    ...(chat.lineRevision &&
      "path" in chat.evidence &&
      typeof chat.evidence.path === "string" && {
        filePath: chat.evidence.path,
      }),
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
