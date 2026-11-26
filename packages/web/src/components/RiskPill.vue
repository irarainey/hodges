<script setup lang="ts">
import type { PullReport } from "@workspace/core/contracts";
import { riskQualifier } from "@workspace/core/risk";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";

const props = defineProps<{ level: PullReport["level"]; report?: PullReport; qualifier?: string }>();
const note = computed(() => props.report ? riskQualifier(props.report) : props.qualifier);
const labels = { low: "Low risk", medium: "Medium risk", risky: "Risky", dangerous: "Dangerous", unrated: "Not rated" };
</script>

<template>
  <Badge variant="secondary" class="risk-label" :data-level="level">{{ labels[level] }}</Badge>
  <span v-if="note" class="text-xs text-muted-foreground">{{ note }}</span>
</template>
