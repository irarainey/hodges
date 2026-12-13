<script setup lang="ts">
import { ArrowLeft, ArrowUp, MessageSquarePlus, X } from "@lucide/vue";
import { isReviewChatId, type LineChatSelection, type ReviewChatRequest, type ReviewChatResult, type ReviewChatSummary } from "@workspace/core/contracts";
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useApiClient } from "../../api/injection";
import CopyButton from "../../content/CopyButton.vue";
import MarkdownText from "../../content/MarkdownText";
import { usePreferences } from "../../preferences/preferences";
import { useRequestTerms } from "../../repository/provider-presentation";
import RepositoryLink from "../../repository/RepositoryLink.vue";
import ConversationList from "./ConversationList.vue";
import { type ChatTarget, conversationName, fileConversation, isCurrentConversation } from "./chat-target";
import type { conversationTitles } from "./conversation-titles";

const props = defineProps<{ repository: string; subject: number | string; target: ChatTarget; revision?: string; currentIds?: ReadonlySet<string>; titles: ReturnType<typeof conversationTitles>; noteDiscussion?: (id: string, discussed?: boolean) => void }>();
const emit = defineEmits<{ close: []; openHistory: [thread: ReviewChatSummary] }>();
const api = useApiClient();
const prefs = usePreferences();
const terms = useRequestTerms();
const heading = useTemplateRef<HTMLElement>("heading");
const transcript = useTemplateRef<HTMLElement>("transcript");
const composer = useTemplateRef<HTMLFormElement>("composer");
const id = ref<string>();
const threads = shallowRef<ReviewChatSummary[]>([]);
function isCurrent(item: ReviewChatSummary) {
  return isCurrentConversation(item, props.currentIds, props.revision);
}
const currentThreads = computed(() => threads.value.filter(isCurrent));
const earlierThreads = computed(() => threads.value.filter(item => !isCurrent(item)));
const outdatedOpen = ref(false);
const thread = shallowRef<ReviewChatResult["thread"]>();
const currentThread = computed(() => !!thread.value && isCurrent(thread.value));
const threadName = computed(() => thread.value && conversationName(thread.value, currentThread.value));
const initialLines = shallowRef<LineChatSelection>();
const fileScope = shallowRef<Extract<ChatTarget, { file: unknown }>>();
const sending = ref("");
const partialReply = ref("");
const retrying = ref(false);
const thinking = computed(() => !!sending.value && !partialReply.value);
const messages = computed(() => thread.value ? [
  { speaker: "Hodges", text: thread.value.reviewSummary },
  ...thread.value.turns.flatMap(turn => [
    { speaker: "You", text: turn.question },
    { speaker: "Hodges", text: turn.answer },
  ]),
  ...(sending.value ? [{ speaker: "You", text: sending.value }, { speaker: "Hodges", text: partialReply.value }] : []),
] : []);
const question = ref("");
const limit = 2000;
const busy = ref<"loading" | "sending" | "starting" | "deleting">();
const composerBusy = computed(() => !!sending.value || (!!busy.value && busy.value !== "starting"));
const error = ref("");
const notice = ref("");
let version = 0;
let listed = false;
let lastId: string | undefined;
let unconfirmed: Extract<ReviewChatRequest, { action: "ask" }> | undefined;
let restart: Promise<void> | undefined;

function focusChat() {
  (composer.value?.querySelector("textarea") ?? heading.value)?.focus({ preventScroll: true });
}
watch(composer, form => {
  // Follow focus into the loaded conversation only if the reader hasn't moved on.
  if (form && document.activeElement === heading.value) focusChat();
});

function followList() {
  if (!listed || !props.currentIds || !fileScope.value) return;
  const { file, reviewId } = fileScope.value;
  id.value = fileConversation(threads.value, file, reviewId && props.currentIds.has(reviewId) ? reviewId : undefined, props.revision, lastId);
  if (id.value) {
    listed = false;
    return load();
  }
}

function nearLatest() {
  const pane = transcript.value;
  return !pane || pane.scrollHeight - pane.clientHeight - pane.scrollTop < 32;
}

async function request(action: Exclude<ReviewChatRequest, { action: "nameConversation" | "deleteArchive" }>): Promise<void> {
  const run = ++version;
  const current = () => run === version;
  const noteDiscussion = props.noteDiscussion;
  const { titles, subject } = props;
  const answering = action.action === "ask" ? thread.value : undefined;
  async function scrollToLatest() {
    await nextTick();
    if (current() && transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight;
  }
  busy.value = action.action === "ask" ? "sending" : action.action === "restart" ? "starting" : action.action === "deleteHistory" ? "deleting" : "loading";
  const previous = action.action === "restart" ? thread.value : undefined;
  if (previous) {
    thread.value = { ...previous, title: undefined, turns: [] };
    question.value = "";
    void nextTick().then(() => { if (current()) focusChat(); });
  }
  sending.value = action.action === "ask" ? action.question : "";
  partialReply.value = "";
  retrying.value = false;
  if (action.action === "ask") {
    question.value = "";
    void scrollToLatest();
  }
  error.value = notice.value = "";
  try {
    const result = await api.reviewChat(props.repository, subject, action, action.action === "ask" ? (delta) => {
      if (!current() || !sending.value) return;
      const follow = nearLatest();
      retrying.value = delta === null;
      partialReply.value = delta === null ? "" : partialReply.value + delta;
      if (follow) void scrollToLatest();
    } : undefined);
    if (action.action === "deleteHistory") {
      if (result.deletedId !== action.id) throw new Error("Could not confirm deletion. Reload conversations to check.");
      noteDiscussion?.(action.id, false);
      if (!current()) return;
      const index = earlierThreads.value.findIndex(item => item.id === action.id);
      const next = earlierThreads.value[index + 1] ?? earlierThreads.value[index - 1];
      threads.value = threads.value.filter(item => item.id !== action.id);
      if (lastId === action.id) lastId = undefined;
      notice.value = "Conversation deleted.";
      await nextTick();
      if (current() && document.activeElement === document.body) {
        const row = next && transcript.value?.querySelector<HTMLButtonElement>(`[data-chat-id="${CSS.escape(next.id)}"]`);
        (row || heading.value)?.focus();
      }
      return;
    }
    if (action.action === "resume" && result.thread) {
      if (!current()) return;
      if (!isReviewChatId(result.thread.id)) throw new Error("This conversation wasn't available.");
      if (!isCurrent(result.thread) || (action.file && result.thread.id !== action.ids[0] && result.thread.filePath !== action.file))
        return request({ action: "list" });
      id.value = result.thread.id;
    } else if (action.action === "list" || action.action === "resume") {
      if (!current()) return;
      if (!result.threads) throw new Error("The conversation list wasn't available.");
      threads.value = [...result.threads].sort((a, b) => b.updatedAt - a.updatedAt);
      lastId = result.lastId;
      listed = true;
      return followList();
    }
    if (!result.thread || (action.action === "lines"
      ? !isReviewChatId(result.thread.id) || result.thread.lineRevision !== action.selection.revision
      : action.action !== "resume" && result.thread.id !== action.id))
      throw new Error("This conversation wasn't available.");
    if (action.action === "ask" && result.thread.turns[action.expectedTurns]?.question !== action.question)
      throw new Error("The new reply wasn't in the conversation.");
    if (action.action === "restart" && (result.thread.archived || result.thread.turns.length))
      throw new Error("The new conversation wasn't available.");
    // A reply may finish after the user closes chat or opens another thread.
    if (result.thread.turns.length && !result.thread.lineRevision) noteDiscussion?.(result.thread.id);
    if (!current()) {
      if (action.action === "ask") titles.leave(subject, result.thread);
      return;
    }
    const follow = action.action !== "ask" || nearLatest();
    thread.value = result.thread;
    partialReply.value = "";
    sending.value = "";
    if (action.action === "lines") {
      id.value = result.thread.id;
      initialLines.value = undefined;
      if (currentThread.value && !result.thread.turns.length)
        return request({ action: "ask", id: result.thread.id, expectedTurns: 0, expectedUpdatedAt: result.thread.updatedAt,
          question: "Explain these lines in the context of this change. What should the reader understand?" });
    }
    if (action.action === "restart") {
      notice.value = "Your previous conversation is in history.";
    } else if (action.action === "ask") {
      notice.value = "Hodges replied.";
    } else if (unconfirmed) {
      // The reply may have been saved even if the send request failed.
      if (result.thread.turns[unconfirmed.expectedTurns]?.question === unconfirmed.question) {
        if (question.value.trim() === unconfirmed.question) question.value = "";
        notice.value = "The reply was saved.";
      } else {
        notice.value = "No reply was saved. You can send your question again.";
      }
    }
    unconfirmed = undefined;
    await nextTick();
    if (follow && current() && transcript.value) transcript.value.scrollTop = result.thread.turns.length ? transcript.value.scrollHeight : 0;
  } catch (cause) {
    if (!current()) {
      if (answering) titles.leave(subject, answering);
      return;
    }
    if (action.action === "ask") {
      unconfirmed = action;
      question.value = action.question;
      sending.value = "";
      partialReply.value = "";
    }
    error.value = cause instanceof Error && cause.message ? cause.message
      : action.action === "ask" ? "Could not load the reply." : "Could not load the conversation.";
    if (previous) {
      thread.value = previous;
      error.value = `Couldn't confirm the new conversation. Reload before sending. ${error.value}`;
    }
  } finally {
    if (current()) busy.value = undefined;
  }
}

function load() {
  if (id.value) return request({ action: "read", id: id.value });
  if (initialLines.value) return request({ action: "lines", selection: initialLines.value, model: prefs.selectedModels[0] || undefined });
  const file = fileScope.value?.file, reviewId = fileScope.value?.reviewId;
  const ids = props.currentIds;
  if (ids && file)
    return request({ action: "resume", file, revision: props.revision, ids: reviewId && ids.has(reviewId) ? [reviewId] : [] });
  return request({ action: "list" });
}
function leaveThread() {
  if (busy.value !== "sending") props.titles.leave(props.subject, thread.value);
}
function deleteFromHistory(item: ReviewChatSummary) {
  if (!props.currentIds || isCurrent(item) || busy.value) return;
  return request({ action: "deleteHistory", id: item.id, expectedUpdatedAt: item.updatedAt });
}
function open(reviewId?: string, lines?: LineChatSelection, scope?: typeof fileScope.value) {
  if (!version || reviewId || lines) void nextTick(focusChat);
  if (version && !scope && !fileScope.value && !lines && !initialLines.value && id.value === reviewId) return;
  leaveThread();
  listed = false;
  fileScope.value = scope;
  initialLines.value = lines;
  id.value = reviewId;
  threads.value = [];
  thread.value = undefined;
  unconfirmed = undefined;
  question.value = "";
  return load();
}
async function backToList() {
  const previous = id.value;
  if (thread.value && !isCurrent(thread.value)) outdatedOpen.value = true;
  await open();
  await nextTick();
  if (!id.value) {
    const row = previous && transcript.value?.querySelector<HTMLButtonElement>(`[data-chat-id="${CSS.escape(previous)}"]`);
    (row || heading.value)?.focus({ preventScroll: true });
  }
}
watch(() => props.target, target => {
  outdatedOpen.value = false;
  return "file" in target ? open(undefined, undefined, target) : open(target.id, target.lines);
}, { immediate: true });
watch(() => props.currentIds, followList);
watch(() => props.titles.saved.value, saved => {
  if (saved?.subject === props.subject && !id.value && !initialLines.value && !fileScope.value && busy.value !== "deleting") void load();
});
onBeforeUnmount(() => { leaveThread(); version++; });
async function send() {
  const text = question.value.trim();
  if (!text || question.value.length > limit || composerBusy.value || error.value || !currentThread.value) return;
  if (busy.value === "starting") {
    // Let Enter submit immediately, but never send against the old transcript.
    const run = version;
    sending.value = text;
    question.value = "";
    await restart;
    if (run !== version) return;
    sending.value = "";
    if (error.value || !currentThread.value) {
      question.value = text;
      return;
    }
  }
  const active = thread.value;
  if (!active || busy.value) return;
  return request({ action: "ask", id: active.id, question: text, expectedTurns: active.turns.length, expectedUpdatedAt: active.updatedAt });
}
function startNew() {
  const active = thread.value;
  if (active && currentThread.value && active.turns.length && !busy.value && !error.value)
    restart = request({ action: "restart", id: active.id, expectedUpdatedAt: active.updatedAt });
}
function composerKey(event: KeyboardEvent) {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void send();
}
</script>

<template>
  <aside id="review-chat-panel" class="review-chat-panel" aria-labelledby="review-chat-title" @keydown.esc.stop.prevent="emit('close')">
      <header class="flex shrink-0 items-center gap-2 border-b px-4 py-3">
        <Button v-if="id || fileScope?.file || initialLines" type="button" size="icon-sm" variant="ghost" aria-label="Back to conversations" title="Back to conversations" @click="backToList"><ArrowLeft aria-hidden="true" /></Button>
        <img src="/favicon-32x32.png" alt="" width="32" height="32" class="shrink-0">
        <div class="min-w-0 flex-1">
          <p class="muted truncate text-xs">Hodges · <template v-if="typeof subject === 'string'">Branch <code :title="subject">{{ subject }}</code></template><template v-else>{{ terms.title }} <RepositoryLink :repository="repository" :reference="subject" /></template></p>
          <h2 id="review-chat-title" ref="heading" tabindex="-1" class="truncate font-semibold" :title="threadName ?? fileScope?.file">
            <template v-if="thread?.commit && !thread.title">Commit <RepositoryLink :repository="repository" :reference="thread.commit" /></template>
            <template v-else>{{ threadName ?? fileScope?.file ?? (initialLines ? "Explain these lines" : id ? "Review conversation" : "Current conversations") }}</template>
          </h2>
        </div>
        <Button v-if="currentThread" type="button" size="xs" variant="quiet" :disabled="!!busy || !!error || !thread?.turns.length"
          title="Archive this conversation and start a new one" @click="startNew"><MessageSquarePlus aria-hidden="true" /> New conversation</Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Close conversations" title="Close conversations" @click="emit('close')">
          <X aria-hidden="true" />
        </Button>
      </header>
      <p v-if="!currentIds" role="status" class="muted shrink-0 border-b px-4 py-2 text-sm">Load the {{ typeof subject === "string" ? "branch comparison" : `${terms.noun} details` }} to see which reviews are current.</p>
      <p v-else-if="thread?.archived" role="note" class="shrink-0 border-b bg-muted px-4 py-2 text-sm">Archived conversation. You can read these messages, but you can't add to them.</p>
      <p v-else-if="thread && !currentThread" role="note" class="shrink-0 border-b bg-muted px-4 py-2 text-sm">
        <strong>Read-only conversation.</strong> This review<template v-if="thread.head"> at <RepositoryLink :repository="repository" :reference="thread.head" /></template> is no longer current. Choose <strong>Ask Hodges</strong> on a current review to ask a question.
      </p>
      <div ref="transcript" class="workspace-scroll min-h-0 flex-1" :class="{ 'bg-muted/40': thread }">
      <div v-if="fileScope?.file && !id && !busy && !error" class="px-6 py-4 text-sm">
        No current conversation for this file. Choose <strong>Ask Hodges</strong> on its review or <strong>Explain these lines</strong> in its diff to start one.
      </div>
      <div v-else-if="!fileScope?.file && !id && !initialLines && currentIds" class="px-6 py-4">
        <ConversationList v-if="currentThreads.length" current :repository="repository" :threads="currentThreads" aria-label="Current conversations, most recent first" @open="emit('openHistory', $event)" />
        <p v-else-if="!busy && !error" class="text-sm">No current conversations. Choose <strong>Ask Hodges</strong> on a review or <strong>Explain these lines</strong> in a file diff to start one.</p>
        <details v-if="earlierThreads.length" :open="outdatedOpen" @toggle="outdatedOpen = ($event.currentTarget as HTMLDetailsElement).open" class="mt-4 border-t pt-3 text-sm">
          <summary class="cursor-pointer">Conversation history ({{ earlierThreads.length }})</summary>
          <p class="muted mt-2">These conversations are read-only. Deleting one removes its messages, not the review.</p>
          <ConversationList :repository="repository" :threads="earlierThreads" :deleting="!!busy" aria-label="Historical conversations, most recent first"
            @open="emit('openHistory', $event)" @delete-history="deleteFromHistory" />
        </details>
      </div>
      <div v-if="thread" class="px-4 py-4 text-sm sm:px-6">
        <ol aria-label="Conversation, oldest first" class="flex flex-col gap-3">
          <li v-for="(message, index) in messages" :key="index" class="flex min-w-0 max-w-[88%] flex-col gap-1 wrap-anywhere"
            :class="message.speaker === 'You' ? 'items-end self-end' : 'items-start self-start'">
            <div class="muted flex flex-wrap items-center gap-x-1 px-1 text-xs">
              <strong>{{ message.speaker }}</strong>
              <span v-if="index === 0 && thread.head" class="ml-2">Review at <RepositoryLink :repository="repository" :reference="thread.head" /></span>
              <CopyButton v-if="index !== messages.length - 1 || !sending" :text="message.text" label="Copy message" :aria-label="`Copy message ${index + 1} from ${message.speaker === 'You' ? 'you' : 'Hodges'}`" />
            </div>
            <div class="min-w-0 max-w-full rounded-xl border px-3 py-2 shadow-xs"
              :class="message.speaker === 'You' ? 'rounded-br-sm border-transparent bg-(--selected)' : 'rounded-bl-sm bg-background'">
              <p v-if="index === messages.length - 1 && thinking" role="status" class="flex items-center gap-2 text-primary">
                {{ retrying ? "Hodges is retrying" : "Hodges is thinking" }}
                <span aria-hidden="true" class="inline-flex items-center gap-1.5">
                  <span v-for="dot in 3" :key="dot" class="thinking-dot"></span>
                </span>
              </p>
              <MarkdownText v-else-if="message.speaker === 'You'" plain class="whitespace-pre-wrap" :text="message.text" />
              <MarkdownText v-else :text="message.text" :reflow="index === 0" />
            </div>
          </li>
        </ol>
      </div>
      <p v-if="busy === 'deleting'" role="status" class="muted px-6 py-2 text-sm">Deleting conversation…</p>
      <p v-else-if="busy === 'loading' || notice" role="status" class="muted px-6 py-2 text-sm" :class="{ 'sr-only': notice === 'Hodges replied.' }">
        {{ busy === "loading" ? (id || initialLines ? "Loading conversation…" : "Loading conversations…") : notice }}
      </p>
      <div v-if="error" class="notice mx-6 my-2">
        <p role="alert" class="wrap-anywhere">
          <strong v-if="unconfirmed">Reload the conversation to check whether your question was answered.</strong>
          {{ error }}
        </p>
        <Button type="button" size="sm" variant="outline" class="mt-2" @click="load">
          {{ id || initialLines ? "Reload conversation" : "Reload conversations" }}
        </Button>
      </div>
      </div>
      <form v-if="currentThread" ref="composer" class="grid shrink-0 gap-1 border-t px-4 pt-3 pb-1.5" @submit.prevent="send">
        <div class="flex items-end gap-2">
          <Textarea id="review-chat-question" v-model="question" :maxlength="limit" :readonly="composerBusy" rows="1" class="max-h-28 min-h-9 min-w-0 flex-1 resize-none rounded-2xl"
            placeholder="Ask Hodges…" aria-label="Follow-up question" aria-describedby="review-chat-help review-chat-count" @keydown="composerKey" />
          <Button type="submit" size="icon" class="rounded-full" aria-label="Send question" title="Send question"
            :disabled="composerBusy || !!error || !question.trim() || question.length > limit"><ArrowUp aria-hidden="true" /></Button>
        </div>
        <span id="review-chat-count" class="muted text-right text-xs tabular-nums" :class="{ 'sr-only': question.length < limit - 200 }">{{ question.length }} / {{ limit }}</span>
        <p id="review-chat-help" class="muted text-center text-[0.6875rem] leading-tight">{{ typeof subject === "string" ? "Questions go to the model. Nothing is posted to the repository." : `Questions go to the model, not the ${terms.short}.` }}</p>
      </form>
  </aside>
</template>
