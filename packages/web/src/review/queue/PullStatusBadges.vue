<script setup lang="ts">
import { MessageSquare } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { Badge } from "@/components/ui/badge";
import { commentCountLabel } from "./pull-queue";

defineProps<{ pr: PullSummary; hasComments: boolean; commentCount?: number; newComments: boolean }>();
</script>

<template>
  <Badge v-if="hasComments" as="span" variant="secondary" class="bg-sky-200 text-sky-950 dark:bg-sky-900 dark:text-sky-100" :class="{ 'new-comments': newComments }" title="Comments">
    <MessageSquare aria-hidden="true" />{{ commentCountLabel(commentCount) }}<span v-if="newComments"> · New</span>
  </Badge>
  <slot />
  <Badge v-if="pr.draft" as="span" variant="secondary" class="bg-muted-foreground px-2.5 font-semibold text-background" title="Draft">
    Draft
  </Badge>
  <Badge v-if="pr.hasConflicts" as="span" variant="outline" class="border-amber-600 text-amber-800 dark:text-amber-300" :title="`Merge conflicts with ${pr.target}`">
    Merge conflicts
  </Badge>
</template>
