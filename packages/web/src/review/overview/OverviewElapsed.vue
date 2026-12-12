<script setup lang="ts">
import { useIntervalFn, useTimestamp } from "@vueuse/core";
import { computed } from "vue";

const props = defineProps<{ since: number }>();
const now = useTimestamp({ scheduler: tick => useIntervalFn(tick, 1000) });
const seconds = computed(() => Math.max(0, Math.floor((now.value - props.since) / 1000)));
</script>

<template>
  <span role="timer" aria-live="off" aria-label="Time spent writing the overview" class="shrink-0 text-xs tabular-nums text-muted-foreground">{{ Math.floor(seconds / 60) }}:{{ String(seconds % 60).padStart(2, "0") }} elapsed</span>
</template>
