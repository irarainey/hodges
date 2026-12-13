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
const lastKey = (subject: number | string) =>
  typeof subject === "string" ? `branch:${subject}` : String(subject);

export function rememberConversation(
  store: CacheScope,
  url: string,
  subject: number | string,
  result: ReviewChatResult,
) {
  if (result.thread && !result.thread.archived)
    store.set(url, lastKind, lastKey(subject), result.thread.id);
  return result;
}

export function listConversations(
  store: CacheScope,
  url: string,
  subject: number | string,
): ReviewChatResult {
  const kind = chatKind(subject);
  const lastId = store.get<string>(url, lastKind, lastKey(subject));
  return {
    ...(lastId && store.has(url, kind, lastId) && { lastId }),
    threads: store
      .history<ReviewChatSummary>(url, indexKind(subject))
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
  subject: number | string,
  focus: Extract<ReviewChatRequest, { action: "resume" }>,
): { id: string } | { list: ReviewChatResult } {
  const ids = new Set(focus.ids);
  const lastId = store.get<string>(url, lastKind, lastKey(subject));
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
  if (lastId && store.has(url, chatKind(subject), lastId)) {
    const recent = store.get<ReviewChatSummary>(
      url,
      indexKind(subject),
      lastId,
    );
    // A review opened for its first question may not have a history row yet.
    const item =
      recent &&
      restoreSummary(recent, () =>
        store.get<StoredChat>(url, chatKind(subject), lastId),
      );
    if (choose(item ? [item] : [], lastId) === lastId) return { id: lastId };
  }
  const list = listConversations(store, url, subject);
  const threads = list.threads ?? [];
  threads.sort((a, b) => b.updatedAt - a.updatedAt);
  const id = choose(threads, list.lastId);
  return id ? { id } : { list };
}

function emptyConversation(chat: StoredChat): StoredChat {
  return {
    ...chat,
    title: undefined,
    turns: [],
    updatedAt: Math.max(Date.now(), chat.updatedAt + 1),
  };
}

export function deleteHistory(
  store: CacheScope,
  url: string,
  subject: number | string,
  op: Extract<ReviewChatRequest, { action: "deleteArchive" | "deleteHistory" }>,
): ReviewChatResult {
  const { id } = op;
  return store.transaction(() => {
    const kind = chatKind(subject);
    const chat = store.get<StoredChat>(url, kind, id);
    if (op.action === "deleteArchive" && !chat?.archived)
      throw new RepositoryError("Only archived conversations can be deleted.");
    if (!chat || !store.has(url, indexKind(subject), id))
      throw new RepositoryError("This conversation is no longer in history.");
    if (
      op.action === "deleteHistory" &&
      chat.updatedAt !== op.expectedUpdatedAt
    )
      throw new RepositoryError(
        "This conversation changed. Reload history before deleting it.",
      );
    if (chat.archived) store.delete(url, kind, id);
    else store.set(url, kind, id, emptyConversation(chat));
    store.delete(url, indexKind(subject), id);
    if (store.get<string>(url, lastKind, lastKey(subject)) === id)
      store.delete(url, lastKind, lastKey(subject));
    return { deletedId: id };
  });
}

function assertUnchanged(
  store: CacheScope,
  url: string,
  subject: number | string,
  id: string,
  chat: StoredChat,
) {
  const latest = store.get<StoredChat>(url, chatKind(subject), id);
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
  subject: number | string,
  id: string,
  chat: StoredChat,
) {
  store.set(url, chatKind(subject), id, chat);
  store.set(url, indexKind(subject), id, summary(id, chat));
}

export function saveReply(
  store: CacheScope,
  url: string,
  subject: number | string,
  id: string,
  chat: StoredChat,
  turn: ReviewChatTurn,
) {
  return store.transaction(() => {
    // A title can be saved while a follow-up is waiting for its answer.
    chat.title = assertUnchanged(store, url, subject, id, chat).title;
    chat.turns.push(turn);
    chat.updatedAt = Math.max(Date.now(), chat.updatedAt + 1);
    save(store, url, subject, id, chat);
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
  subject: number | string,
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
      const latest = store.get<StoredChat>(url, chatKind(subject), id);
      if (
        !latest ||
        latest.updatedAt !== chat.updatedAt ||
        latest.archived !== chat.archived ||
        latest.title !== chat.title ||
        latest.turns.length !== chat.turns.length
      )
        return;
      save(store, url, subject, id, { ...latest, title });
      saved = true;
    });
  });
  return saved ? { namedId: id } : {};
}

export function restartConversation(
  store: CacheScope,
  url: string,
  subject: number | string,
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
    assertUnchanged(store, url, subject, id, chat);
    // Review buttons and line selections keep their stable link to the current
    // conversation. History gets a separate, read-only copy of the old turns.
    save(store, url, subject, archiveId, archive);
    const fresh = emptyConversation(chat);
    save(store, url, subject, id, fresh);
    return rememberConversation(store, url, subject, view(id, fresh));
  });
  if (!chat.title && host.runTitleJob && generateTitle) {
    const finish = host.activity?.("updateArchiveTitle");
    void updateConversationTitle(
      store,
      url,
      subject,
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
