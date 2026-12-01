<script setup lang="ts">
import { ArrowDown, ArrowRight, ArrowUp, Ellipsis, FilePenLine, GitBranch, LoaderCircle, MessageSquare, Play, RefreshCw, TriangleAlert, X } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from "reka-ui";
import { computed, provide } from "vue";
import { Button } from "@/components/ui/button";
import { commentCountLabel } from "../review/pull-queue";
import { type PullReviewState, reviewActionLabel } from "../review/pull-reviews";
import type { queueAssessment } from "../review/queue-assessments";
import ApprovalPill from "./ApprovalPill.vue";
import DescriptionStatusPill from "./DescriptionStatusPill.vue";
import { hintAttributeKey } from "./hint-attribute";
import RepositoryLink from "./RepositoryLink.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ repository: string; pr: PullSummary; assessment: ReturnType<typeof queueAssessment>; selected: boolean; state?: PullReviewState; itemActivity?: string; change?: string; refreshing: boolean; refreshDisabled: boolean }>();
const emit = defineEmits<{ open: []; refresh: []; review: []; cancel: [] }>();
provide(hintAttributeKey, "data-status-hint");
const busy = computed(() => !!props.state?.phase);
const reviewLabel = computed(() => reviewActionLabel("PR", !!props.assessment.level, props.state?.error));
const activity = computed(() => {
  switch (props.state?.phase) {
    case "queued": return "Review queued";
    case "files": return "Reviewing files";
    case "running": return "Generating overview";
    case "description": return "Checking description";
    default: return props.itemActivity;
  }
});
const branchLabel = computed(() => {
  const { source, target, comparison } = props.pr;
  return `From ${source} to ${target}. ${comparison?.ahead ?? "Unknown"} ahead, ${comparison?.behind ?? "unknown"} behind.${comparison?.unavailable ? ` ${comparison.unavailable}` : ""}`;
});
</script>

<template>
  <li class="queue-item" :class="{ 'is-selected': selected }" :data-status-hint="change ? `${change}. ${branchLabel}` : branchLabel">
    <div class="pull-row">
      <button :id="`open-pr-${pr.number}`" type="button" class="pull-select min-w-0 flex-1 text-left" :aria-pressed="selected"
        :aria-label="pr.title" :aria-describedby="`pr-flags-${pr.number} queue-status-${pr.number}`" @click="emit('open')"><strong>{{ pr.title }}</strong></button>
      <DropdownMenuRoot>
        <DropdownMenuTrigger as-child>
          <Button type="button" variant="ghost" size="icon-xs" class="relative shrink-0 text-muted-foreground"
            :aria-label="`Actions for PR #${pr.number}`" :data-status-hint="`Actions for PR #${pr.number}`">
            <RefreshCw v-if="refreshing" class="motion-safe:animate-spin" /><Ellipsis v-else />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent align="end" :side-offset="4" class="queue-action-menu">
            <DropdownMenuItem :disabled="busy" @select="emit('review')"><Play />{{ reviewLabel }}</DropdownMenuItem>
            <DropdownMenuItem :disabled="refreshDisabled" @select="emit('refresh')"><RefreshCw />Refresh PR</DropdownMenuItem>
            <DropdownMenuItem v-if="busy" @select="emit('cancel')"><X />Cancel review</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </div>
    <div class="queue-meta">
      <RepositoryLink class="relative shrink-0" :repository="repository" :reference="pr.number" />
      <span class="truncate" :data-status-hint="pr.author">{{ pr.author }}</span>
      <label :id="`pr-flags-${pr.number}`" :for="`open-pr-${pr.number}`" class="ml-auto inline-flex shrink-0 items-center gap-1">
        <span v-if="pr.hasComments" class="queue-flag bg-sky-200 text-sky-950 dark:bg-sky-900 dark:text-sky-100" :data-status-hint="commentCountLabel(pr.commentCount)"><MessageSquare aria-hidden="true" /><span class="sr-only">{{ commentCountLabel(pr.commentCount) }}</span></span>
        <ApprovalPill v-if="pr.approvedByMe" :count="pr.approvalCount" />
        <span v-if="pr.draft" class="queue-flag bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-zinc-100" data-status-hint="Draft"><FilePenLine aria-hidden="true" /><span class="sr-only">Draft</span></span>
        <span v-if="pr.hasConflicts" class="queue-flag text-amber-800 dark:text-amber-300" :data-status-hint="`Merge conflicts with ${pr.target}`"><TriangleAlert /><span class="sr-only">Merge conflicts</span></span>
      </label>
    </div>
    <div class="queue-branches" :data-status-hint="branchLabel">
      <span class="sr-only">{{ branchLabel }}</span>
      <span class="queue-branch-pair" aria-hidden="true"><GitBranch /><code class="truncate">{{ pr.source }}</code><ArrowRight /><code class="truncate">{{ pr.target }}</code></span>
      <span class="queue-count" aria-hidden="true"><ArrowUp />{{ pr.comparison?.ahead ?? "—" }}</span>
      <span class="queue-count" aria-hidden="true"><ArrowDown />{{ pr.comparison?.behind ?? "—" }}</span>
    </div>
    <div :id="`queue-status-${pr.number}`" class="queue-assessment">
      <span v-if="change" class="sr-only">{{ change }}</span>
      <span v-if="activity" role="status" class="inline-flex items-center gap-1">
        <LoaderCircle aria-hidden="true" class="size-3 motion-safe:animate-spin" />{{ activity }}
      </span>
      <span v-if="assessment.level && assessment.description !== 'Checking'" class="inline-flex items-center gap-1">
        <span aria-hidden="true">Description:</span>
        <DescriptionStatusPill :status="assessment.description ?? 'Not checked'" />
      </span>
      <span v-if="assessment.level" class="ml-auto inline-flex items-center gap-1">
        {{ assessment.previous ? "Previous risk" : "Overview risk" }}
        <RiskPill :level="assessment.level" :qualifier="assessment.qualifier" />
      </span>
      <span v-else-if="!busy && !state?.error">{{ pr.partiallyReviewed || state?.partial ? "Partially reviewed" : "Not reviewed" }}</span>
    </div>
    <p v-if="state?.error" role="alert" class="notice">{{ state.error }}</p>
  </li>
</template>
