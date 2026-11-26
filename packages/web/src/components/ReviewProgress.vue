<script setup lang="ts">
import { Clock3, LoaderCircle } from "@lucide/vue";
import { computed } from "vue";

const props = defineProps<{ label?: string; queued?: boolean; preparing?: boolean; compact?: boolean }>();
const status = computed(() => props.label ?? (props.queued ? "Queued" : props.preparing ? "Reviewing files…" : "Reviewing…"));
</script>

<template>
  <span class="review-progress" role="status" :title="compact ? status : undefined">
    <Clock3 v-if="queued" aria-hidden="true" />
    <LoaderCircle v-else class="motion-safe:animate-spin" aria-hidden="true" />
    <span :class="{ 'sr-only': compact }">{{ status }}</span>
  </span>
</template>
