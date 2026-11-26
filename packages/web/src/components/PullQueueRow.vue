<script setup lang="ts">
import { GitPullRequest, Play, RefreshCw, X } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { FileActivity } from "../review/file-reviews";
import type { PullReviewState } from "../review/pull-reviews";
import ReviewProgress from "./ReviewProgress.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ pr: PullSummary; selected: boolean; state?: PullReviewState; fileActivity?: FileActivity }>();
const emit = defineEmits<{ open: []; review: []; cancel: [] }>();
const activity = computed(() => props.fileActivity === "running" ? "files" : props.state?.phase ?? props.fileActivity);
const action = computed(() => {
  const verb = props.state?.phase ? "Cancel review of" : props.state?.level ? "Regenerate review of" : "Review";
  return `${verb} PR #${props.pr.number}`;
});
</script>

<template>
  <li class="queue-item">
    <button type="button" class="pull-row" :aria-pressed="selected" @click="emit('open')">
      <GitPullRequest aria-hidden="true" />
      <span>
        <strong>{{ pr.title }}</strong>
        <small>#{{ pr.number }} · {{ pr.author }}</small>
        <span class="queue-review-status">
          <RiskPill v-if="state?.level" :level="state.level" />
          <Badge v-else-if="!activity" variant="outline">Not reviewed</Badge>
          <ReviewProgress v-if="activity" :queued="activity === 'queued'" :preparing="activity === 'files'" />
        </span>
      </span>
    </button>
    <Button type="button" size="icon-sm" variant="ghost" :aria-label="action" :title="action"
      @click="state?.phase ? emit('cancel') : emit('review')">
      <X v-if="state?.phase" /><RefreshCw v-else-if="state?.level" /><Play v-else />
    </Button>
    <p v-if="state?.error" role="alert" class="notice">{{ state.error }}</p>
  </li>
</template>
