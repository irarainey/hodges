<script setup lang="ts">
import { GitPullRequestDraft, MessageSquare, TriangleAlert } from "@lucide/vue";
import type { PullSummary } from "@workspace/core/repositories";
import { Badge } from "@/components/ui/badge";

defineProps<{ pr: PullSummary; hasComments: boolean }>();
</script>

<template>
  <Badge v-if="hasComments" as="span" variant="secondary" class="bg-sky-200 text-sky-950 dark:bg-sky-900 dark:text-sky-100" title="Has comments">
    <MessageSquare aria-hidden="true" class="hidden @max-[11.5rem]/pill-pair:block @max-[18rem]/crowded-pills:block" />
    <span class="@max-[11.5rem]/pill-pair:sr-only @max-[18rem]/crowded-pills:sr-only">Has comments</span>
  </Badge>
  <slot />
  <Badge v-if="pr.draft" as="span" variant="secondary" class="bg-muted-foreground px-2.5 font-semibold text-background" title="Draft">
    <GitPullRequestDraft aria-hidden="true" class="hidden @max-[9rem]/crowded-pills:block" />
    <span class="@max-[9rem]/crowded-pills:sr-only">Draft</span>
  </Badge>
  <Badge v-if="pr.hasConflicts" as="span" variant="outline" class="border-amber-600 text-amber-800 dark:text-amber-300" :title="`Merge conflicts with ${pr.target}`">
    <TriangleAlert aria-hidden="true" class="hidden @max-[11.5rem]/pill-pair:block @max-[18rem]/crowded-pills:block" />
    <span class="@max-[11.5rem]/pill-pair:sr-only @max-[18rem]/crowded-pills:sr-only">Merge conflicts</span>
  </Badge>
</template>
