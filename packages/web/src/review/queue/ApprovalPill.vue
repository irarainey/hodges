<script setup lang="ts">
import { Check } from "@lucide/vue";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";

const props = defineProps<{ count?: number; showLabel?: boolean }>();
const countLabel = computed(() => props.count === undefined
  ? "Approvals"
  : `${props.count} ${props.count === 1 ? "Approval" : "Approvals"}`);
const label = computed(() => props.count === undefined
  ? "Approved by you"
  : `Approved by you · ${countLabel.value}`);
</script>

<template>
  <Badge as="span" variant="secondary" class="gap-1 bg-emerald-100 px-1 text-emerald-950 tabular-nums dark:bg-emerald-900 dark:text-emerald-100" :title="label">
    <span v-if="showLabel" aria-hidden="true">{{ countLabel }}</span>
    <Check v-else aria-hidden="true" class="size-3" />
    <span v-if="!showLabel && count !== undefined" aria-hidden="true">{{ count }}</span>
    <span class="sr-only">{{ label }}</span>
  </Badge>
</template>
