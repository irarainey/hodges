<script setup lang="ts">
import type { PullSummary } from "@workspace/core/repositories";
import { Badge } from "@/components/ui/badge";

defineProps<{ pr: PullSummary }>();
</script>

<template>
  <Badge v-if="pr.draft" as="span" variant="secondary" class="bg-muted-foreground px-2.5 font-semibold text-background">Draft</Badge>
  <Badge v-if="pr.hasConflicts" as="span" variant="outline" class="border-amber-600 text-amber-800 dark:text-amber-300" :title="`Merge conflicts with ${pr.target}`">Merge conflicts</Badge>
</template>
