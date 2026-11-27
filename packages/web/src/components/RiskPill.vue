<script setup lang="ts">
import type { ReviewReport } from "@workspace/core/contracts";
import { Badge } from "@/components/ui/badge";

defineProps<{ level: ReviewReport["level"]; qualifier?: string }>();
const labels = { ok: "OK", low: "Low", medium: "Medium", risky: "Risky", dangerous: "Dangerous", unrated: "Not rated" };
</script>

<template>
  <span class="inline-flex min-w-0 items-center justify-end" :title="qualifier">
    <span v-if="qualifier" class="sr-only">{{ qualifier }}: </span>
    <Badge variant="secondary" class="risk-label" :data-level="level">{{ labels[level] }}</Badge>
  </span>
</template>
