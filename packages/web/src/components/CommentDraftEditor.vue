<script setup lang="ts">
import type {
  CommentDraft,
  HumanConfirmedComment,
} from "@workspace/core/pull-requests";
import { computed, ref, watch } from "vue";

const props = defineProps<{ draft: CommentDraft }>();
const emit = defineEmits<{ send: [comment: HumanConfirmedComment] }>();
const read = ref(false);
const body = ref("");
const revision = ref(0);
watch(
  () => props.draft,
  (draft) => {
    revision.value++;
    body.value = draft.body;
    read.value = false;
  },
  { deep: true, immediate: true, flush: "sync" },
);
const canSend = computed(
  () =>
    read.value &&
    body.value.trim() !== "" &&
    body.value.trim() !== props.draft.body.trim(),
);

function send(event: MouseEvent) {
  if (!event.isTrusted || !canSend.value) return;
  const comment = Object.freeze({
    action: "send-reviewed-edit",
    sendId: crypto.randomUUID(),
    target: Object.freeze({ ...props.draft.target }),
    body: body.value.trim(),
  } as const);
  read.value = false;
  // This is the sole issuer; drafting and permission grants cannot create a Send.
  emit("send", comment as HumanConfirmedComment);
}
</script>

<template>
  <section :key="revision" aria-label="Review comment draft">
    <p>{{ draft.target.pullRequestUrl }} · {{ draft.target.path }}:{{ draft.target.line }} ({{ draft.target.side }}, {{ draft.target.commit }})</p>
    <p>{{ draft.severity }} · Confidence: {{ draft.confidence }} · {{ draft.rationale }}</p>
    <label>Review and edit the comment <textarea v-model="body"></textarea></label>
    <label class="choice"><input v-model="read" type="checkbox"> I have read this comment.</label>
    <button type="button" :disabled="!canSend" @click="send">Send Review Comment</button>
  </section>
</template>
