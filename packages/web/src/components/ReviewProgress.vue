<script setup lang="ts">
import { Clock3, LoaderCircle } from "@lucide/vue";
import { computed } from "vue";
import type { FileReviewCount } from "../review/pull-reviews";

const props = defineProps<{ label?: string; queued?: boolean; preparing?: boolean; compact?: boolean; fileCount?: FileReviewCount }>();
const status = computed(() => {
  if (props.label) return props.label;
  if (props.queued) return "Queued";
  if (props.fileCount) return `Files checked: ${props.fileCount.checked} of ${props.fileCount.total}`;
  return props.preparing ? "Loading review evidence…" : "Reviewing…";
});
</script>

<template>
  <span class="review-progress" role="status" :title="compact ? status : undefined">
    <Clock3 v-if="queued" aria-hidden="true" />
    <LoaderCircle v-else class="motion-safe:animate-spin" aria-hidden="true" />
    <span :class="{ 'sr-only': compact }">{{ status }}</span>
  </span>
</template>
