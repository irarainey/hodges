<script setup lang="ts">
import type { ReviewReport } from "@workspace/core/contracts";
import { riskQualifier } from "@workspace/core/risk";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";

const props = defineProps<{ level: ReviewReport["level"]; report?: ReviewReport; qualifier?: string }>();
const note = computed(() => props.report ? riskQualifier(props.report) : props.qualifier);
const labels = { ok: "OK", low: "Low", medium: "Medium", risky: "Risky", dangerous: "Dangerous", unrated: "Not rated" };
</script>

<template>
  <span class="inline-flex min-w-0 items-center justify-end gap-1.5 text-right">
    <span v-if="note" class="text-xs text-muted-foreground">{{ note }}</span>
    <Badge variant="secondary" class="risk-label" :data-level="level">{{ labels[level] }}</Badge>
  </span>
</template>
