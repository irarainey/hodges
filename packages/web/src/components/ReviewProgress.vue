<script setup lang="ts">
import { Clock3, LoaderCircle } from "@lucide/vue";
import { computed } from "vue";
import type { ReviewCount } from "../review/pull-reviews";

const props = defineProps<{ label?: string; queued?: boolean; preparing?: boolean; reviewingPr?: boolean; compact?: boolean; count?: ReviewCount; unit?: "Files" | "Commits" }>();
const status = computed(() => {
  if (props.label) return props.label;
  if (props.queued) return "Queued";
  if (props.count) {
    const { checked, total, reused } = props.count;
    return props.unit === "Commits" ? `Commits reviewed: ${checked} of ${total}`
      : `Files checked: ${checked} of ${total}${reused ? ` (${reused} reused)` : ""}`;
  }
  if (props.reviewingPr) return "Reviewing PR";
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
