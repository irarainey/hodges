<script setup lang="ts">
import type { ReviewReport } from "@workspace/core/contracts";
import { riskLevelLabels as labels } from "@workspace/core/risk";
import { Badge } from "@/components/ui/badge";

defineProps<{ level: ReviewReport["level"]; qualifier?: string; count?: number }>();
</script>

<template>
  <span class="inline-flex min-w-0 items-center justify-end" :title="qualifier">
    <span v-if="qualifier" class="sr-only">{{ qualifier }}: </span>
    <Badge as="span" variant="secondary" class="risk-label" :data-level="level">
      {{ labels[level] }} <span v-if="count !== undefined" class="tabular-nums">{{ count }}</span>
    </Badge>
  </span>
</template>
