<script setup lang="ts">
import type { PullReport } from "@workspace/core/contracts";
import { Badge } from "@/components/ui/badge";

defineProps<{ level: PullReport["level"] }>();
const labels = { low: "Low risk", risky: "Risky", unrated: "Not rated" };
</script>

<template>
  <Badge variant="secondary" class="risk-label" :data-level="level">{{ labels[level] }}</Badge>
</template>
