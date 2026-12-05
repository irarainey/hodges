import { randomUUID } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { AnalysisEngine } from "../contracts/analysis-engine";
import {
  conversationTitleLimit,
  type ReviewChatResult,
  type ReviewChatSummary,
  type ReviewChatTurn,
} from "../contracts/chat";
import {
  type activityLog,
  failureOutcome,
} from "../observability/activity-log";
import { RepositoryError } from "../repository/errors";
import type { SessionReviewSlots } from "../review/scheduler";
import {
  chatKind,
  indexKind,
  restoreSummary,
  type StoredChat,
  summary,
  view,
} from "./conversation";

const lastKind = "last-review-chat";

export function rememberConversation(
  store: CacheScope,
  url: string,
  number: number,
  result: ReviewChatResult,
) {
  if (result.thread && !result.thread.archived)
    store.set(url, lastKind, String(number), result.thread.id);
  return result;
}

export function listConversations(
  store: CacheScope,
  url: string,
  number: number,
): ReviewChatResult {
  const kind = chatKind(number);
  const lastId = store.get<string>(url, lastKind, String(number));
  return {
    ...(lastId && store.has(url, kind, lastId) && { lastId }),
    threads: store
      .history<ReviewChatSummary>(url, indexKind(number))
      .map((row) => row.value)
      .filter((thread) => store.has(url, kind, thread.id))
      .map((thread) =>
        restoreSummary(thread, () =>
          store.get<StoredChat>(url, kind, thread.id),
        ),
      ),
  };
}

export function deleteArchive(
  store: CacheScope,
  url: string,
  number: number,
  id: string,
): ReviewChatResult {
  return store.transaction(() => {
    const kind = chatKind(number);
    if (!store.get<StoredChat>(url, kind, id)?.archived)
      throw new RepositoryError("Only archived conversations can be deleted.");
    store.delete(url, kind, id);
    store.delete(url, indexKind(number), id);
    return { deletedId: id };
  });
}

function assertUnchanged(
  store: CacheScope,
  url: string,
  number: number,
  id: string,
  chat: StoredChat,
) {
  const latest = store.get<StoredChat>(url, chatKind(number), id);
  if (
    !latest ||
    latest.updatedAt !== chat.updatedAt ||
    latest.turns.length !== chat.turns.length ||
    latest.archived
  )
    throw new RepositoryError(
      "This conversation changed. Reopen it before continuing.",
    );
}

function save(
  store: CacheScope,
  url: string,
  number: number,
  id: string,
  chat: StoredChat,
) {
  store.set(url, chatKind(number), id, chat);
  store.set(url, indexKind(number), id, summary(id, chat));
}

export function saveReply(
  store: CacheScope,
  url: string,
  number: number,
  id: string,
  chat: StoredChat,
  turn: ReviewChatTurn,
) {
  return store.transaction(() => {
    assertUnchanged(store, url, number, id, chat);
    chat.turns.push(turn);
    chat.updatedAt = Math.max(Date.now(), chat.updatedAt + 1);
    save(store, url, number, id, chat);
    return view(id, chat);
  });
}

export interface ChatModelHost {
  credentials: Credentials;
  slots: SessionReviewSlots;
  activity?: ReturnType<typeof activityLog>;
  runTitleJob?: (
    work: (lifetime: AbortSignal) => Promise<void>,
  ) => Promise<void>;
}

export function restartConversation(
  store: CacheScope,
  url: string,
  number: number,
  id: string,
  chat: StoredChat,
  { credentials, slots, activity, runTitleJob }: ChatModelHost,
  generateTitle?: AnalysisEngine["titleConversation"],
) {
  const opening = chat.turns[0];
  if (!opening)
    throw new RepositoryError("This conversation is already empty.");
  const characters = Array.from(opening.question.trim().replace(/\s+/gu, " "));
  if (characters.length > conversationTitleLimit)
    characters.splice(conversationTitleLimit - 1, characters.length, "…");
  const archiveId = randomUUID();
  const result = store.transaction(() => {
    assertUnchanged(store, url, number, id, chat);
    // Review buttons and line selections keep their stable link to the current
    // conversation. History gets a separate, read-only copy of the old turns.
    save(store, url, number, archiveId, {
      ...chat,
      archived: true,
      title: characters.join(""),
    });
    const fresh = {
      ...chat,
      turns: [],
      updatedAt: Math.max(Date.now(), chat.updatedAt + 1),
    };
    save(store, url, number, id, fresh);
    return rememberConversation(store, url, number, view(id, fresh));
  });
  if (runTitleJob && generateTitle) {
    const finish = activity?.("updateArchiveTitle");
    void runTitleJob(async (lifetime) => {
      const title = await slots.run(lifetime, () =>
        generateTitle(
          credentials,
          opening,
          lifetime,
          chat.report ? chat.report.model : chat.model,
        ),
      );
      lifetime.throwIfAborted();
      store.transaction(() => {
        // The archive may have expired or been removed while the model ran.
        const archive = store.get<StoredChat>(url, chatKind(number), archiveId);
        if (archive?.archived)
          save(store, url, number, archiveId, { ...archive, title });
      });
    }).then(
      () => finish?.("completed"),
      (error) => finish?.(failureOutcome(error), undefined, error),
    );
  }
  return result;
}
