<script setup lang="ts">
import type { ReviewReport } from "@workspace/core/contracts";
import { Badge } from "@/components/ui/badge";
import { useHintAttribute } from "./hint-attribute";

const hintAttribute = useHintAttribute();
defineProps<{ level: ReviewReport["level"]; qualifier?: string; count?: number }>();
const labels = { ok: "OK", low: "Low", medium: "Medium", risky: "Risky", dangerous: "Dangerous", unrated: "Not rated" };
</script>

<template>
  <span class="inline-flex min-w-0 items-center justify-end" v-bind="{ [hintAttribute]: qualifier }">
    <span v-if="qualifier" class="sr-only">{{ qualifier }}: </span>
    <Badge as="span" variant="secondary" class="risk-label" :data-level="level">
      {{ labels[level] }} <span v-if="count !== undefined" class="tabular-nums">{{ count }}</span>
    </Badge>
  </span>
</template>
