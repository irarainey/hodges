<script setup lang="ts">
import type {
  CommentDraft,
  HumanConfirmedComment,
} from "@workspace/core/pull-requests";
import { parsePullRequestUrl } from "@workspace/core/repositories";
import { computed, ref, useId, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import RepositoryLink from "../repository/RepositoryLink.vue";

const props = defineProps<{ draft: CommentDraft }>();
const pull = computed(() => parsePullRequestUrl(props.draft.target.pullRequestUrl));
const emit = defineEmits<{ send: [comment: HumanConfirmedComment] }>();
const read = ref(false);
const body = ref("");
const revision = ref(0);
const bodyId = useId();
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
  <section :key="revision" class="form-card" aria-label="Review comment draft">
    <h2>Review comment draft</h2>
    <div>
      <p class="muted"><a v-if="pull" :href="draft.target.pullRequestUrl" target="_blank" rel="noopener noreferrer" class="underline">{{ draft.target.pullRequestUrl }}</a><template v-else>{{ draft.target.pullRequestUrl }}</template></p>
      <code>{{ draft.target.path }}:{{ draft.target.line }}</code>
      <small>({{ draft.target.side }}, <RepositoryLink v-if="pull" :repository="pull.repository" :reference="draft.target.commit" :length="40" /><template v-else>{{ draft.target.commit }}</template>)</small>
    </div>
    <div class="action-row">
      <Badge variant="outline">{{ draft.severity }}</Badge
      ><small>Confidence: {{ draft.confidence }}</small>
    </div>
    <p><strong>Rationale:</strong> {{ draft.rationale }}</p>
    <label :for="bodyId"
      >Review and edit the comment
      <Textarea :id="bodyId" v-model="body" /></label
    >
    <label class="choice"
      ><input v-model="read" type="checkbox"> I have read this comment.</label
    >
    <Button type="button" :disabled="!canSend" @click="send"
      >Send review comment</Button
    >
  </section>
</template>
