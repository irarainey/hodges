<script setup lang="ts">
import { FileDiff, GitCommitHorizontal, Layers, MessagesSquare } from "@lucide/vue";
import type { ReviewReport } from "@workspace/core/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import RiskPill from "../review/reports/RiskPill.vue";

defineProps<{
  label: string;
  subject: string;
  chatOpen: boolean;
  chatAvailable: boolean;
  loading: boolean;
  reviewBusy: boolean;
  wholeReviewBusy: boolean;
  overviewRating?: ReviewReport["level"];
  fileRating?: ReviewReport["level"];
  commitRating?: ReviewReport["level"];
  fileCount?: string;
  commitCount?: { count: number; truncated: boolean };
}>();
defineEmits<{ toggleChat: [] }>();
</script>

<template>
  <div class="flex w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-0.75 pr-2">
    <TabsList :aria-label="label" class="section-tabs h-auto min-w-0 max-w-full flex-wrap items-stretch p-0">
      <TabsTrigger value="overview">
        <slot name="overview-icon"><Layers /></slot> Overview
        <RiskPill v-if="overviewRating" class="tab-risk" :level="overviewRating" :title="`Last completed ${subject} review`" />
      </TabsTrigger>
      <TabsTrigger value="files">
        <slot name="files-icon"><FileDiff /></slot> Files
        <Badge v-if="fileCount !== undefined" as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">{{ fileCount }}</Badge>
        <RiskPill v-if="fileRating" class="tab-risk" :level="fileRating" :title="`Highest file rating for this ${subject} head`" />
      </TabsTrigger>
      <slot name="description" />
      <TabsTrigger value="commits">
        <slot name="commits-icon"><GitCommitHorizontal /></slot> Commits
        <Badge v-if="commitCount" as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">{{ commitCount.count }}{{ commitCount.truncated ? "+" : "" }}</Badge>
        <RiskPill v-if="commitRating" class="tab-risk" :level="commitRating" title="Latest review of the current head commit" />
      </TabsTrigger>
      <slot name="comments" />
    </TabsList>
    <div class="ml-auto flex items-center gap-1">
      <slot name="actions" />
      <Button v-if="!wholeReviewBusy && (loading || chatAvailable || chatOpen)" type="button" size="xs" variant="quiet"
        aria-controls="review-chat-panel" aria-label="Conversations" :aria-expanded="chatOpen" :disabled="loading || reviewBusy"
        :title="loading ? 'Conversations are unavailable while the review is loading.' : reviewBusy ? 'Conversations are unavailable while a review is in progress.' : chatOpen ? 'Close conversations' : 'Open conversations'" @click="$emit('toggleChat')">
        <MessagesSquare aria-hidden="true" /><span class="hidden @min-[40rem]:inline">Conversations</span>
      </Button>
    </div>
  </div>
</template>
