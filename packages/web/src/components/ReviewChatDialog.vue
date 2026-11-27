<script setup lang="ts">
import { ArrowLeft, ArrowUp, X } from "@lucide/vue";
import type { ReviewChatRequest, ReviewChatResult, ReviewChatSummary } from "@workspace/core/contracts";
import { computed, nextTick, ref, shallowRef, useTemplateRef } from "vue";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useApiClient } from "../api/injection";
import MarkdownText from "./MarkdownText";

const props = defineProps<{ repository: string; pullNumber: number }>();
const api = useApiClient();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const heading = useTemplateRef<HTMLElement>("heading");
const transcript = useTemplateRef<HTMLElement>("transcript");
const id = ref<string>();
const threads = shallowRef<ReviewChatSummary[]>([]);
const thread = shallowRef<ReviewChatResult["thread"]>();
const sending = ref("");
const messages = computed(() => thread.value ? [
  { speaker: "Hodges", text: thread.value.reviewSummary },
  ...thread.value.turns.flatMap(turn => [
    { speaker: "You", text: turn.question },
    { speaker: "Hodges", text: turn.answer },
  ]),
  ...(sending.value ? [{ speaker: "You", text: sending.value }] : []),
] : []);
const question = ref("");
const limit = 2000;
const busy = ref<"loading" | "sending">();
const error = ref("");
const notice = ref("");
let version = 0;
let unconfirmed: Extract<ReviewChatRequest, { action: "ask" }> | undefined;

async function request(action: ReviewChatRequest) {
  const run = ++version;
  const current = () => run === version && dialog.value?.open;
  busy.value = action.action === "ask" ? "sending" : "loading";
  sending.value = action.action === "ask" ? action.question : "";
  if (action.action === "ask") {
    question.value = "";
    void nextTick(() => { if (current() && transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight; });
  }
  error.value = notice.value = "";
  try {
    const result = await api.reviewChat(props.repository, props.pullNumber, action);
    if (!current()) return;
    if (action.action === "list") {
      if (!result.threads) throw new Error("The conversation list wasn't available.");
      threads.value = [...result.threads].sort((a, b) => b.updatedAt - a.updatedAt);
      return;
    }
    if (!result.thread || result.thread.id !== action.id)
      throw new Error("This conversation wasn't available.");
    if (action.action === "ask" && result.thread.turns[action.expectedTurns]?.question !== action.question)
      throw new Error("The new reply wasn't in the conversation.");
    thread.value = result.thread;
    sending.value = "";
    if (action.action === "ask") {
      notice.value = "Hodges replied.";
    } else if (unconfirmed) {
      // The reply may have been saved even if the send request failed.
      if (result.thread.turns[unconfirmed.expectedTurns]?.question === unconfirmed.question) {
        if (question.value.trim() === unconfirmed.question) question.value = "";
        notice.value = "Your reply is here.";
      } else {
        notice.value = "Conversation refreshed. You can send your question again.";
      }
    }
    unconfirmed = undefined;
    await nextTick();
    if (current() && transcript.value) transcript.value.scrollTop = result.thread.turns.length ? transcript.value.scrollHeight : 0;
  } catch (cause) {
    if (!current()) return;
    if (action.action === "ask") {
      unconfirmed = action;
      question.value = action.question;
      sending.value = "";
    }
    error.value = cause instanceof Error && cause.message ? cause.message : "Something went wrong. Please try again.";
  } finally {
    if (current()) busy.value = undefined;
  }
}

function load() {
  return request(id.value ? { action: "read", id: id.value } : { action: "list" });
}
function open(reviewId?: string) {
  id.value = reviewId;
  threads.value = [];
  thread.value = undefined;
  unconfirmed = undefined;
  question.value = "";
  if (!dialog.value?.open) dialog.value?.showModal();
  void nextTick(() => { if (dialog.value?.open) heading.value?.focus(); });
  return load();
}
function send() {
  const active = thread.value;
  const text = question.value.trim();
  if (!active || busy.value || error.value || !text || question.value.length > limit) return;
  return request({ action: "ask", id: active.id, question: text, expectedTurns: active.turns.length });
}
function composerKey(event: KeyboardEvent) {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void send();
}
defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="preferences-dialog" aria-labelledby="review-chat-title">
    <div class="preferences-form h-[min(42rem,86dvh)]">
      <header class="flex shrink-0 items-center gap-2 border-b px-4 py-3">
        <Button v-if="id" type="button" size="icon-sm" variant="ghost" aria-label="All conversations" title="All conversations" @click="open()"><ArrowLeft aria-hidden="true" /></Button>
        <img src="/favicon-32x32.png" alt="" width="32" height="32" class="shrink-0">
        <div class="min-w-0 flex-1">
          <p class="muted text-xs">Hodges · Pull request #{{ pullNumber }}</p>
          <h2 id="review-chat-title" ref="heading" tabindex="-1" class="truncate font-semibold" :title="thread?.label">{{ id ? thread?.label ?? "Review conversation" : "Review conversations" }}</h2>
        </div>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Close conversations" title="Close conversations" @click="dialog?.close()">
          <X aria-hidden="true" />
        </Button>
      </header>
      <div v-if="!id" class="overflow-y-auto px-6 py-4">
        <p class="muted text-sm">Reopen a conversation about this pull request, a file, or a commit, including earlier reviews.</p>
        <ul v-if="threads.length" aria-label="Conversations, most recent first" class="mt-3 grid gap-2">
          <li v-for="item in threads" :key="item.id">
            <Button type="button" size="sm" variant="outline" class="h-auto w-full flex-wrap justify-between gap-x-3 whitespace-normal py-2 text-left" @click="open(item.id)">
              <span class="min-w-0 wrap-anywhere">{{ item.label }}</span>
              <time class="muted font-normal" :datetime="new Date(item.updatedAt).toISOString()">{{ new Date(item.updatedAt).toLocaleString() }}</time>
            </Button>
          </li>
        </ul>
        <p v-else-if="!busy && !error" class="mt-3 text-sm">No conversations yet. Choose “Ask a follow-up” on a review to start one.</p>
      </div>
      <div v-if="thread" ref="transcript" class="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/40 px-4 py-4 text-sm sm:px-6">
        <ol aria-label="Conversation, oldest first" class="flex flex-col gap-3">
          <li v-for="(message, index) in messages" :key="index" class="flex min-w-0 max-w-[88%] flex-col gap-1 wrap-anywhere"
            :class="message.speaker === 'You' ? 'items-end self-end' : 'items-start self-start'">
            <div class="muted px-1 text-xs">
              <strong>{{ message.speaker }}</strong>
              <span v-if="index === 0 && thread.head" class="ml-2">Review at <code>{{ thread.head.slice(0, 8) }}</code></span>
            </div>
            <div class="min-w-0 max-w-full rounded-xl border px-3 py-2 shadow-xs"
              :class="message.speaker === 'You' ? 'rounded-br-sm border-transparent bg-[var(--selected)]' : 'rounded-bl-sm bg-background'">
              <p v-if="message.speaker === 'You'" class="whitespace-pre-wrap">{{ message.text }}</p>
              <MarkdownText v-else :text="message.text" :reflow="index === 0" />
            </div>
          </li>
        </ol>
        <p v-if="sending" role="status" class="muted mt-2 px-1 text-xs">Hodges is typing…</p>
      </div>
      <p v-if="busy === 'loading' || notice" role="status" class="muted px-6 py-2 text-sm" :class="{ 'sr-only': notice === 'Hodges replied.' }">
        {{ busy === "loading" ? "Loading…" : notice }}
      </p>
      <div v-if="error" class="notice mx-6 my-2">
        <p role="alert" class="wrap-anywhere">
          <template v-if="unconfirmed">Couldn't confirm a reply. Reload the conversation before sending again.</template>
          {{ error }}
        </p>
        <Button type="button" size="sm" variant="outline" class="mt-2" @click="load">
          {{ unconfirmed ? "Reload conversation" : "Try again" }}
        </Button>
      </div>
      <form v-if="thread" class="grid shrink-0 gap-1.5 border-t px-4 py-3" @submit.prevent="send">
        <div class="flex items-end gap-2">
          <Textarea id="review-chat-question" v-model="question" :maxlength="limit" :readonly="!!busy" rows="1" class="max-h-28 min-h-9 min-w-0 flex-1 resize-none rounded-2xl"
            placeholder="Ask a follow-up…" aria-label="Follow-up question" aria-describedby="review-chat-help review-chat-count" @keydown="composerKey" />
          <Button type="submit" size="icon" class="rounded-full" aria-label="Send question" title="Send question"
            :disabled="!!busy || !!error || !question.trim() || question.length > limit"><ArrowUp aria-hidden="true" /></Button>
        </div>
        <div class="muted flex items-end justify-between gap-2 px-1 text-xs">
          <p id="review-chat-help">Sent to your review model, not posted to the PR.</p>
          <span id="review-chat-count" class="shrink-0 tabular-nums" :class="{ 'sr-only': question.length < limit - 200 }">{{ question.length }} / {{ limit }}</span>
        </div>
      </form>
    </div>
  </dialog>
</template>
