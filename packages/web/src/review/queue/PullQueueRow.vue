<script setup lang="ts">
import { ArrowDown, ArrowRight, ArrowUp, Ellipsis, FileDiff, FilePenLine, GitBranch, LoaderCircle, MessageSquare, RefreshCw, TriangleAlert, X } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from "reka-ui";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useRequestTerms } from "../../repository/provider-presentation";
import RepositoryLink from "../../repository/RepositoryLink.vue";
import type { PullReviewState } from "../overview/pull-reviews";
import RiskPill from "../reports/RiskPill.vue";
import ApprovalPill from "./ApprovalPill.vue";
import PullTimestamp from "./PullTimestamp";
import { commentCountLabel } from "./pull-queue";
import type { queueAssessment } from "./queue-assessments";

type ItemPhase = "queued" | "running";
const props = defineProps<{ repository: string; pr: PullSummary; assessment: ReturnType<typeof queueAssessment>; selected: boolean; state?: PullReviewState; commitPhase?: ItemPhase; filePhase?: ItemPhase; change?: string; newComments: boolean; refreshing: boolean; refreshDisabled: boolean; preview?: boolean }>();
const emit = defineEmits<{ open: []; refresh: []; review: []; cancel: [] }>();
const busy = computed(() => !!props.state?.phase);
const terms = useRequestTerms();
const actions = computed(() => `Actions for ${terms.short} ${terms.prefix}${props.pr.number}`);
const fileLabel = computed(() => {
  const files = props.pr.changedFiles;
  if (!files) return props.preview ? "Loading changed file count" : "Changed file count unavailable";
  return `${files.truncated ? "At least " : ""}${files.count} changed ${files.count === 1 ? "file" : "files"}`;
});
const activity = computed(() => {
  switch (props.state?.phase) {
    case "queued": return "Review queued";
    case "files": return "Reviewing files";
    case "running": return "Generating overview";
    case "description": return "Checking description";
  }
  if (props.commitPhase) return props.commitPhase === "queued" ? "Commit review queued" : "Reviewing commit";
  if (props.filePhase) return props.filePhase === "queued" ? "File review queued" : "Reviewing files";
});
const branchLabel = computed(() => {
  const { source, target, comparison } = props.pr;
  return `From ${source} to ${target}. ${comparison?.ahead ?? "Unknown"} ahead, ${comparison?.behind ?? "unknown"} behind.${comparison?.unavailable ? ` ${comparison.unavailable}` : ""}`;
});
</script>

<template>
  <li class="queue-item" :class="{ 'is-selected': selected }" :title="[pr.title, change, branchLabel].filter(Boolean).join('\n')">
    <div class="pull-row">
      <button :id="`open-pr-${pr.number}`" type="button" class="pull-select min-w-0 flex-1 text-left" :aria-pressed="selected"
        :aria-label="pr.title" :aria-describedby="`pr-flags-${pr.number} queue-status-${pr.number}`" @click="emit('open')"><strong>{{ pr.title }}</strong></button>
      <DropdownMenuRoot>
        <DropdownMenuTrigger as-child>
          <Button type="button" variant="ghost" size="icon-xs" class="relative shrink-0 text-muted-foreground"
            :aria-label="actions" :title="actions">
            <RefreshCw v-if="refreshing" class="motion-safe:animate-spin" /><Ellipsis v-else />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent align="end" :side-offset="4" class="queue-action-menu">
            <DropdownMenuItem v-if="busy" @select="emit('cancel')"><X />Cancel review</DropdownMenuItem>
            <DropdownMenuItem v-else @select="emit('review')"><RefreshCw />{{ assessment.level || assessment.outdatedHead ? "Review all files again" : "Review" }}</DropdownMenuItem>
            <DropdownMenuItem :disabled="refreshDisabled" @select="emit('refresh')"><RefreshCw />Refresh {{ terms.short }}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </div>
    <div class="queue-meta">
      <RepositoryLink class="relative shrink-0" :repository="repository" :reference="pr.number" />
      <span class="truncate" :title="pr.author">{{ pr.author }}</span>
      <label :id="`pr-flags-${pr.number}`" :for="`open-pr-${pr.number}`" class="ml-auto inline-flex shrink-0 items-center gap-1">
        <span class="queue-flag summary-pill [--pill-accent:var(--color-violet-500)]" :title="fileLabel">
          <FileDiff aria-hidden="true" /><span aria-hidden="true">{{ pr.changedFiles?.count ?? "—" }}{{ pr.changedFiles?.truncated ? "+" : "" }}</span>
          <span class="sr-only">{{ fileLabel }}</span>
        </span>
        <span v-if="pr.hasComments" class="queue-flag summary-pill [--pill-accent:var(--color-sky-500)]" :class="{ 'new-comments': newComments }" :title="commentCountLabel(pr.commentCount)">
          <MessageSquare aria-hidden="true" />
          <span v-if="pr.commentCount !== undefined" aria-hidden="true">{{ pr.commentCount }}</span>
          <span class="sr-only">{{ commentCountLabel(pr.commentCount) }}{{ newComments ? ". New comments." : "" }}</span>
        </span>
        <ApprovalPill class="queue-flag summary-pill [--pill-accent:var(--color-emerald-500)]" :feedback="pr" />
        <span v-if="pr.draft" class="queue-flag summary-pill [--pill-accent:var(--color-zinc-500)]" title="Draft"><FilePenLine aria-hidden="true" /><span class="sr-only">Draft</span></span>
        <span v-if="pr.hasConflicts" class="queue-flag summary-pill [--pill-accent:var(--color-amber-500)]" :title="`Merge conflicts with ${pr.target}`"><TriangleAlert aria-hidden="true" /><span class="sr-only">Merge conflicts</span></span>
      </label>
    </div>
    <PullTimestamp :pull="pr" placeholder class="queue-timestamp" />
    <div class="queue-branches">
      <span class="sr-only">{{ branchLabel }}</span>
      <span class="queue-branch-pair" aria-hidden="true"><GitBranch /><code class="truncate">{{ pr.source }}</code><ArrowRight /><code class="truncate">{{ pr.target }}</code></span>
      <span class="queue-count" aria-hidden="true"><ArrowUp />{{ pr.comparison?.ahead ?? "—" }}</span>
      <span class="queue-count" aria-hidden="true"><ArrowDown />{{ pr.comparison?.behind ?? "—" }}</span>
    </div>
    <div :id="`queue-status-${pr.number}`" class="queue-assessment" :class="{ 'flex-wrap': state?.error }">
      <Badge v-if="assessment.outdatedHead && !assessment.replacingOutdated" variant="outline" class="border-red-300 bg-red-100 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        :title="assessment.qualifier ?? 'This review is no longer current.'">
        <TriangleAlert aria-hidden="true" /><span class="sr-only">Review </span>Out of date
      </Badge>
      <span v-if="change" class="sr-only">{{ change }}</span>
      <span v-if="activity" role="status" class="inline-flex min-w-0 items-center gap-1" :title="activity">
        <LoaderCircle aria-hidden="true" class="size-3 shrink-0 motion-safe:animate-spin" /><span class="truncate">{{ activity }}…</span>
      </span>
      <span v-if="assessment.level" class="ml-auto inline-flex shrink-0 items-center gap-1">
        <span class="queue-risk-caption">{{ assessment.outdatedHead ? "Previous risk" : "Overview risk" }}</span>
        <RiskPill :level="assessment.level" :qualifier="assessment.qualifier" />
      </span>
      <span v-else-if="!preview && !assessment.outdatedHead && !activity && !state?.error">{{ pr.partiallyReviewed || state?.partial ? "Partially reviewed" : "Not reviewed" }}</span>
      <p v-if="state?.error" role="alert" class="notice">{{ state.error }}</p>
    </div>
  </li>
</template>
