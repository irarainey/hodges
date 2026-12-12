import { randomUUID } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { AnalysisEngine } from "../contracts/analysis-engine";
import {
  conversationTitleLimit,
  type ReviewChatRequest,
  type ReviewChatResult,
  type ReviewChatSummary,
  type ReviewChatTurn,
} from "../contracts/chat";
import { fileConversation, resumeConversation } from "../contracts/chat-resume";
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

export function chooseResume(
  store: CacheScope,
  url: string,
  number: number,
  focus: Extract<ReviewChatRequest, { action: "resume" }>,
): { id: string } | { list: ReviewChatResult } {
  const ids = new Set(focus.ids);
  const lastId = store.get<string>(url, lastKind, String(number));
  const choose = (threads: ReviewChatSummary[], last?: string) =>
    focus.file
      ? fileConversation(
          threads,
          focus.file,
          focus.ids[0],
          focus.revision,
          last,
        )
      : resumeConversation(threads, last, ids, focus.revision);
  if (lastId && store.has(url, chatKind(number), lastId)) {
    const recent = store.get<ReviewChatSummary>(url, indexKind(number), lastId);
    // A review opened for its first question may not have a history row yet.
    const item =
      recent &&
      restoreSummary(recent, () =>
        store.get<StoredChat>(url, chatKind(number), lastId),
      );
    if (choose(item ? [item] : [], lastId) === lastId) return { id: lastId };
  }
  const list = listConversations(store, url, number);
  const threads = list.threads ?? [];
  threads.sort((a, b) => b.updatedAt - a.updatedAt);
  const id = choose(threads, list.lastId);
  return id ? { id } : { list };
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
  return latest;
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
    // A title can be saved while a follow-up is waiting for its answer.
    chat.title = assertUnchanged(store, url, number, id, chat).title;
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

export async function updateConversationTitle(
  store: CacheScope,
  url: string,
  number: number,
  id: string,
  chat: StoredChat,
  { credentials, slots, runTitleJob }: ChatModelHost,
  generateTitle: AnalysisEngine["titleConversation"],
): Promise<ReviewChatResult> {
  if (!runTitleJob)
    throw new RepositoryError("Conversation titles are unavailable.");
  let saved = false;
  await runTitleJob(async (lifetime) => {
    const title = await slots.run(lifetime, () =>
      generateTitle(
        credentials,
        chat.turns[0],
        lifetime,
        chat.report ? chat.report.model : chat.model,
      ),
    );
    lifetime.throwIfAborted();
    store.transaction(() => {
      const latest = store.get<StoredChat>(url, chatKind(number), id);
      if (
        !latest ||
        latest.updatedAt !== chat.updatedAt ||
        latest.archived !== chat.archived ||
        latest.title !== chat.title ||
        latest.turns.length !== chat.turns.length
      )
        return;
      save(store, url, number, id, { ...latest, title });
      saved = true;
    });
  });
  return saved ? { namedId: id } : {};
}

export function restartConversation(
  store: CacheScope,
  url: string,
  number: number,
  id: string,
  chat: StoredChat,
  host: ChatModelHost,
  generateTitle?: AnalysisEngine["titleConversation"],
) {
  const opening = chat.turns[0];
  if (!opening)
    throw new RepositoryError("This conversation is already empty.");
  const characters = Array.from(opening.question.trim().replace(/\s+/gu, " "));
  if (characters.length > conversationTitleLimit)
    characters.splice(conversationTitleLimit - 1, characters.length, "…");
  const archiveId = randomUUID();
  const archive: StoredChat = {
    ...chat,
    archived: true,
    title: chat.title ?? characters.join(""),
  };
  const result = store.transaction(() => {
    assertUnchanged(store, url, number, id, chat);
    // Review buttons and line selections keep their stable link to the current
    // conversation. History gets a separate, read-only copy of the old turns.
    save(store, url, number, archiveId, archive);
    const fresh = {
      ...chat,
      title: undefined,
      turns: [],
      updatedAt: Math.max(Date.now(), chat.updatedAt + 1),
    };
    save(store, url, number, id, fresh);
    return rememberConversation(store, url, number, view(id, fresh));
  });
  if (!chat.title && host.runTitleJob && generateTitle) {
    const finish = host.activity?.("updateArchiveTitle");
    void updateConversationTitle(
      store,
      url,
      number,
      archiveId,
      archive,
      host,
      generateTitle,
    ).then(
      () => finish?.("completed"),
      (error) => finish?.(failureOutcome(error), undefined, error),
    );
  }
  return result;
}
