<script setup lang="ts">
import { ArrowDown, ArrowUp, GitMerge, GitPullRequest, Play, RefreshCw, X } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { queueRiskQualifier } from "@workspace/core/risk";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { FileActivity } from "../review/file-reviews";
import type { PullReviewState, ReviewCount } from "../review/pull-reviews";
import ReviewProgress from "./ReviewProgress.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ pr: PullSummary; selected: boolean; state?: PullReviewState; fileActivity?: FileActivity; commitCount?: ReviewCount; remainingCommits?: number; change?: string; refreshing: boolean; refreshDisabled: boolean }>();
const emit = defineEmits<{ open: []; refresh: []; review: []; cancel: [] }>();
const activity = computed(() => props.state?.phase ?? (props.commitCount ? "commits" : props.fileActivity?.phase));
const level = computed(() => props.state?.level ?? props.pr.reviewLevel);
const qualifier = computed(() => props.state?.report?.previous ? "Previous review" : props.state?.report ? queueRiskQualifier(props.state.report) : props.pr.reviewQualifier);
const cancellable = computed(() => !!props.state?.phase || !!props.remainingCommits);
const action = computed(() => props.remainingCommits ? "Cancel commit reviews" : props.state?.phase ? "Cancel review" : props.state?.error ? "Retry review" : level.value ? "Review again" : "Review PR");
const actionLabel = computed(() => `${action.value}${action.value === "Review PR" ? "" : " — PR"} #${props.pr.number}`);
const branchLabel = computed(() => {
  const { target, comparison } = props.pr;
  return `Merge target: ${target}. ${comparison?.ahead ?? "Unknown"} ahead, ${comparison?.behind ?? "unknown"} behind.${comparison?.unavailable ? ` ${comparison.unavailable}` : ""}`;
});
</script>

<template>
  <li class="queue-item" :class="{ 'is-selected': selected }">
    <button type="button" class="pull-row" :aria-pressed="selected" :aria-describedby="`queue-status-${pr.number}`"
      :title="branchLabel" @click="emit('open')">
      <GitPullRequest aria-hidden="true" />
      <span class="min-w-0">
        <strong>{{ pr.title }}</strong>
        <small>#{{ pr.number }} · {{ pr.author }}</small>
        <small class="queue-branches">
          <span class="sr-only">{{ branchLabel }}</span>
          <span class="queue-target" aria-hidden="true"><GitMerge /><code class="truncate">{{ pr.target }}</code></span>
          <span class="queue-count" aria-hidden="true"><ArrowUp />{{ pr.comparison?.ahead ?? "—" }}</span>
          <span class="queue-count" aria-hidden="true"><ArrowDown />{{ pr.comparison?.behind ?? "—" }}</span>
        </small>
      </span>
    </button>
    <div class="queue-footer">
      <div class="queue-actions">
        <Button type="button" size="icon-xs" variant="outline" :aria-label="`Refresh PR #${pr.number}`"
          :title="`Refresh PR #${pr.number}`" :disabled="refreshDisabled" @click="emit('refresh')">
          <RefreshCw :class="{ 'motion-safe:animate-spin': refreshing }" />
        </Button>
        <Button type="button" size="xs" variant="outline" :aria-label="actionLabel" :title="actionLabel"
          @click="cancellable ? emit('cancel') : emit('review')">
          <X v-if="cancellable" />
          <Play v-else-if="!level" />
          {{ action }}
        </Button>
      </div>
      <div class="queue-review-status" :id="`queue-status-${pr.number}`">
        <Badge v-if="change" variant="secondary">{{ change }}</Badge>
        <ReviewProgress v-if="activity === 'commits'" unit="Commits" :count="commitCount" />
        <ReviewProgress v-else-if="activity" :queued="activity === 'queued'" :preparing="activity === 'files'" :reviewing-pr="state?.phase === 'running'" :count="state?.fileCount" :label="!state?.phase ? fileActivity?.label : undefined" />
        <RiskPill v-if="level" :level="level" :qualifier="qualifier" />
        <Badge v-else-if="pr.partiallyReviewed || state?.partial" variant="outline">Partially reviewed</Badge>
        <Badge v-else-if="!activity" variant="outline">Not reviewed</Badge>
      </div>
    </div>
    <p v-if="state?.error" role="alert" class="notice">{{ state.error }}</p>
  </li>
</template>
