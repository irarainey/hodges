<script setup lang="ts">
import { ArrowDown, ArrowRight, ArrowUp, GitBranch, GitPullRequest, LoaderCircle, Play, RefreshCw, X } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { queueRiskQualifier } from "@workspace/core/risk";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { type PullReviewState, reviewActionLabel } from "../review/pull-reviews";
import PullStatusBadges from "./PullStatusBadges.vue";
import RepositoryLink from "./RepositoryLink.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ repository: string; pr: PullSummary; selected: boolean; state?: PullReviewState; itemActivity?: string; remainingCommits?: number; change?: string; refreshing: boolean; refreshDisabled: boolean }>();
const emit = defineEmits<{ open: []; refresh: []; review: []; cancel: [] }>();
const level = computed(() => props.state?.run ? props.state.level : props.state?.level ?? props.pr.reviewLevel);
const qualifier = computed(() => props.state?.outdatedHead ? "Review out of date: the PR head changed" : props.state?.report?.previous ? "Previous review" : props.state?.report ? queueRiskQualifier(props.state.report) : props.pr.reviewQualifier);
const busy = computed(() => !!props.state?.phase);
const cancellable = computed(() => busy.value || !!props.remainingCommits);
const hasStatuses = computed(() => level.value || props.pr.draft || props.pr.hasComments || props.pr.hasConflicts);
const reviewLabel = computed(() => reviewActionLabel("PR", !!level.value, props.state?.error));
const cancelLabel = computed(() => `${props.remainingCommits && !props.state?.phase ? "Cancel commit review for" : "Cancel review of"} PR #${props.pr.number}`);
const branchLabel = computed(() => {
  const { source, target, comparison } = props.pr;
  const conflicts = props.pr.hasConflicts === true ? " Merge conflicts reported." : props.pr.hasConflicts === undefined ? " Merge conflict status not confirmed." : "";
  return `From branch ${source} to branch ${target}. ${comparison?.ahead ?? "Unknown"} ahead, ${comparison?.behind ?? "unknown"} behind.${comparison?.unavailable ? ` ${comparison.unavailable}` : ""}${conflicts}`;
});
</script>

<template>
  <li class="queue-item" :class="{ 'is-selected': selected }">
    <div class="pull-row" :title="change ? `${change}. ${branchLabel}` : branchLabel">
      <GitPullRequest aria-hidden="true" />
      <span class="min-w-0">
        <button :id="`open-pr-${pr.number}`" type="button" class="pull-select block text-left" :aria-label="pr.title" :aria-pressed="selected" :aria-describedby="`${hasStatuses ? `pr-flags-${pr.number} ` : ''}queue-status-${pr.number}`" @click="emit('open')"><strong>{{ pr.title }}</strong></button>
        <small class="wrap-anywhere"><RepositoryLink class="relative" :repository="repository" :reference="pr.number" /> · {{ pr.author }}</small>
        <small class="queue-branches">
          <span class="sr-only">{{ branchLabel }}</span>
          <span class="queue-branch-pair" aria-hidden="true">
            <GitBranch /><code class="truncate">{{ pr.source }}</code>
            <ArrowRight /><code class="truncate">{{ pr.target }}</code>
          </span>
          <span class="queue-count" aria-hidden="true"><ArrowUp />{{ pr.comparison?.ahead ?? "—" }}</span>
          <span class="queue-count" aria-hidden="true"><ArrowDown />{{ pr.comparison?.behind ?? "—" }}</span>
        </small>
      </span>
    </div>
    <label v-if="hasStatuses" :for="`open-pr-${pr.number}`" class="block">
      <span class="sr-only">Pull request status:</span>
      <span :id="`pr-flags-${pr.number}`" class="queue-pills">
        <PullStatusBadges :pr="pr" :has-comments="pr.hasComments === true" />
        <RiskPill v-if="level" :level="level" :qualifier="qualifier" />
      </span>
    </label>
    <div class="queue-footer">
      <div class="queue-actions">
        <Button type="button" size="icon-xs" variant="outline" :aria-label="`Refresh PR #${pr.number}`"
          :title="`Refresh PR #${pr.number}`" :disabled="refreshDisabled" @click="emit('refresh')">
          <RefreshCw :class="{ 'motion-safe:animate-spin': refreshing }" />
        </Button>
        <Button type="button" size="xs" variant="outline" :aria-label="`${reviewLabel} #${pr.number}`"
          :aria-busy="busy" :disabled="busy" @click="emit('review')">
          <LoaderCircle v-if="busy" class="motion-safe:animate-spin" aria-hidden="true" />
          <Play v-else aria-hidden="true" />
          {{ reviewLabel }}
        </Button>
        <Button v-if="cancellable" type="button" size="icon-xs" variant="outline"
          :aria-label="cancelLabel" :title="cancelLabel" @click="emit('cancel')">
          <X aria-hidden="true" />
        </Button>
      </div>
      <div class="queue-review-status" :id="`queue-status-${pr.number}`">
        <span class="sr-only">{{ change }}</span>
        <span v-if="busy" class="sr-only" role="status">Review in progress</span>
        <span v-else-if="itemActivity" role="status">{{ itemActivity }}</span>
        <span v-if="!level && !busy && !state?.error">{{ pr.partiallyReviewed || state?.partial ? "Partially reviewed" : "Not reviewed" }}</span>
      </div>
    </div>
    <p v-if="state?.error" role="alert" class="notice">{{ state.error }}</p>
  </li>
</template>
