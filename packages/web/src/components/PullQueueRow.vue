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

const props = defineProps<{ pr: PullSummary; selected: boolean; state?: PullReviewState; fileActivity?: FileActivity; change?: string; refreshing: boolean; refreshDisabled: boolean }>();
const emit = defineEmits<{ open: []; refresh: []; review: []; cancel: [] }>();
const activity = computed(() => props.fileActivity === "running" ? "files" : props.state?.phase ?? props.fileActivity);
const action = computed(() => props.state?.phase ? "Cancel review" : props.state?.error ? "Retry review" : props.state?.level ? "Review again" : "Review PR");
const actionLabel = computed(() => `${action.value}${action.value === "Review PR" ? "" : " — PR"} #${props.pr.number}`);
</script>

<template>
  <li class="queue-item" :class="{ 'is-selected': selected }">
    <button type="button" class="pull-row" :aria-pressed="selected" :aria-describedby="`queue-status-${pr.number}`" @click="emit('open')">
      <GitPullRequest aria-hidden="true" />
      <span>
        <strong>{{ pr.title }}</strong>
        <small>#{{ pr.number }} · {{ pr.author }}</small>
      </span>
    </button>
    <div class="queue-footer">
      <div class="queue-review-status" :id="`queue-status-${pr.number}`">
        <Badge v-if="change" variant="secondary">{{ change }}</Badge>
        <RiskPill v-if="state?.level" :level="state.level" :report="state.report" :qualifier="pr.reviewQualifier" />
        <Badge v-else-if="!activity" variant="outline">Not reviewed</Badge>
        <ReviewProgress v-if="activity" :queued="activity === 'queued'" :preparing="activity === 'files'" />
      </div>
      <div class="queue-actions">
        <Button type="button" size="xs" variant="outline" :aria-label="`Refresh PR #${pr.number}`"
          :title="`Check PR #${pr.number} for changes`" :disabled="refreshDisabled" @click="emit('refresh')">
          <RefreshCw :class="{ 'motion-safe:animate-spin': refreshing }" /> Refresh PR
        </Button>
        <Button type="button" size="xs" variant="outline" :aria-label="actionLabel" :title="actionLabel"
          @click="state?.phase ? emit('cancel') : emit('review')">
          <X v-if="state?.phase" />
          <Play v-else-if="!state?.level" />
          {{ action }}
        </Button>
      </div>
    </div>
    <p v-if="state?.error" role="alert" class="notice">{{ state.error }}</p>
  </li>
</template>
