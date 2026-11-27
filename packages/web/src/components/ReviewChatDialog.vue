<script setup lang="ts">
import { ArrowLeft, X } from "@lucide/vue";
import type { ReviewChatRequest, ReviewChatResult, ReviewChatSummary } from "@workspace/core/contracts";
import { nextTick, ref, shallowRef, useTemplateRef } from "vue";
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
    if (action.action === "ask") {
      question.value = "";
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
    if (current() && transcript.value) transcript.value.scrollTop = transcript.value.scrollHeight;
  } catch (cause) {
    if (!current()) return;
    if (action.action === "ask") unconfirmed = action;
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
defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="preferences-dialog" aria-labelledby="review-chat-title">
    <div class="preferences-form overflow-y-auto">
      <header class="preferences-header flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="muted text-xs">Pull request #{{ pullNumber }}</p>
          <h2 id="review-chat-title" ref="heading" tabindex="-1" class="wrap-anywhere">{{ id ? thread?.label ?? "Review conversation" : "Review conversations" }}</h2>
          <p v-if="thread" class="muted text-xs font-normal">
            Updated <time :datetime="new Date(thread.updatedAt).toISOString()">{{ new Date(thread.updatedAt).toLocaleString() }}</time>
          </p>
        </div>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Close conversations" title="Close conversations" @click="dialog?.close()">
          <X aria-hidden="true" />
        </Button>
      </header>
      <div v-if="id" class="px-4 pt-2">
        <Button type="button" size="sm" variant="ghost" @click="open()"><ArrowLeft aria-hidden="true" /> All conversations</Button>
      </div>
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
      <div v-if="thread" ref="transcript" class="min-h-16 overflow-y-auto px-6 py-3 text-sm">
        <details class="mb-3 rounded-md border px-3 py-2">
          <summary class="font-semibold">Original review <span v-if="thread.head" class="muted font-normal">at <code>{{ thread.head.slice(0, 8) }}</code></span></summary>
          <MarkdownText class="mt-2" :text="thread.reviewSummary" reflow />
        </details>
        <ol v-if="thread.turns.length" aria-label="Questions and answers, oldest first" class="grid gap-4">
          <li v-for="(turn, index) in thread.turns" :key="index" class="grid min-w-0 gap-2 wrap-anywhere">
            <div class="rounded-md bg-muted px-3 py-2">
              <strong class="text-xs">You</strong>
              <p class="whitespace-pre-wrap">{{ turn.question }}</p>
            </div>
            <div class="px-3"><strong class="text-xs">Hodges</strong><MarkdownText :text="turn.answer" /></div>
          </li>
        </ol>
        <p v-else class="muted">Ask what changed, why it matters, or what to check next.</p>
      </div>
      <p v-if="busy || notice" role="status" class="muted px-6 py-2 text-sm">
        {{ busy === "sending" ? "Hodges is answering…" : busy ? "Loading…" : notice }}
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
      <form v-if="thread" class="grid gap-2 border-t px-6 py-3" @submit.prevent="send">
        <label for="review-chat-question" class="text-sm font-semibold">Your follow-up question</label>
        <Textarea id="review-chat-question" v-model="question" :maxlength="limit" :readonly="!!busy" rows="2" class="max-h-28" aria-describedby="review-chat-help review-chat-count" />
        <p id="review-chat-help" class="muted text-xs">Your question and review context go to your review model. Nothing is posted to the pull request.</p>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <small id="review-chat-count" class="muted">{{ question.length }} / {{ limit }} characters</small>
          <Button type="submit" size="sm" :disabled="!!busy || !!error || !question.trim() || question.length > limit">Send question</Button>
        </div>
      </form>
    </div>
  </dialog>
</template>
