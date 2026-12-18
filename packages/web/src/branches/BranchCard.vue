<script setup lang="ts">
import { Ellipsis, FileDiff, GitBranch, GitCommitHorizontal, LoaderCircle, RefreshCw, X } from "@lucide/vue";
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from "reka-ui";
import { useId } from "vue";
import { Button } from "@/components/ui/button";
import RepositoryErrorCard from "../repository/RepositoryErrorCard.vue";
import RiskPill from "../review/reports/RiskPill.vue";
import type { BranchWorkspace } from "./branch-workspace";

defineProps<{ name: string; selected: boolean; saving: boolean; card: ReturnType<BranchWorkspace["card"]> }>();
defineEmits<{ open: []; review: []; refresh: []; cancel: []; remove: [] }>();
const detailsId = useId();
</script>

<template>
  <RepositoryErrorCard v-if="card.error && !card.activity" branch :title="name" :message="card.error"
    :review-failed="card.reviewFailed" :selected="selected" @open="$emit('open')" />
  <li v-else class="queue-item" :class="{ 'is-selected': selected }">
    <div class="pull-row">
      <button type="button" class="pull-select flex min-w-0 flex-1 items-baseline gap-1.5 text-left" :aria-pressed="selected"
        :aria-describedby="detailsId" @click="$emit('open')">
        <GitBranch aria-hidden="true" class="size-3.5 shrink-0 self-start mt-0.5 text-muted-foreground" />
        <strong class="min-w-0 font-mono">{{ name }}</strong>
      </button>
      <DropdownMenuRoot>
        <DropdownMenuTrigger as-child>
          <Button type="button" variant="ghost" size="icon-xs" class="relative shrink-0 text-muted-foreground"
            :aria-label="`Actions for branch ${name}`" :title="`Actions for branch ${name}`">
            <RefreshCw v-if="card.refreshing" class="motion-safe:animate-spin" /><Ellipsis v-else />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent align="end" :side-offset="4" class="queue-action-menu">
            <DropdownMenuItem :disabled="saving || !!card.activity" @select="$emit('review')">
              <RefreshCw aria-hidden="true" />{{ card.level ? "Review again" : "Review" }}
            </DropdownMenuItem>
            <DropdownMenuItem v-if="card.loadingDetails || card.reviewing" @select="$emit('cancel')"><X aria-hidden="true" />{{ card.loadingDetails ? "Cancel loading comparison" : "Cancel review" }}</DropdownMenuItem>
            <DropdownMenuItem v-else :disabled="saving || card.refreshing || !!card.activity" @select="$emit('refresh')">
              <RefreshCw aria-hidden="true" />Refresh branch
            </DropdownMenuItem>
            <DropdownMenuItem :disabled="saving" title="Remove from this list, not from the repository" @select="$emit('remove')">
              <X aria-hidden="true" />Remove from list
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenuRoot>
    </div>
    <div :id="detailsId">
      <div class="queue-branches flex-wrap">
        <span class="min-w-0 flex-auto truncate" :title="card.target">Compare with
          <code v-if="card.target">{{ card.target }}</code><template v-else>default branch</template>
        </span>
        <span class="queue-count" :title="card.files ?? 'File count not loaded'"><FileDiff aria-hidden="true" />{{ card.files ?? "— files" }}</span>
        <span class="queue-count" :title="card.commits ?? 'Commit count not loaded'"><GitCommitHorizontal aria-hidden="true" />{{ card.commits ?? "— commits" }}</span>
      </div>
      <div class="queue-assessment">
        <span v-if="card.activity" role="status" class="inline-flex min-w-0 items-center gap-1">
          <LoaderCircle aria-hidden="true" class="size-3 shrink-0 motion-safe:animate-spin" /><span class="truncate">{{ card.activity }}…</span>
        </span>
        <span v-else-if="card.status || !card.level">{{ card.status ?? "Comparison not loaded" }}</span>
        <span v-if="card.level" class="ml-auto inline-flex shrink-0 items-center gap-1">
          <span class="queue-risk-caption">Overview risk</span><RiskPill :level="card.level" />
        </span>
      </div>
    </div>
  </li>
</template>
