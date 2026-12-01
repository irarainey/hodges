<script setup lang="ts">
import { Check } from "@lucide/vue";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { useHintAttribute } from "./hint-attribute";

const hintAttribute = useHintAttribute();
const props = defineProps<{ count?: number }>();
const label = computed(() => props.count === undefined
  ? "Approved by you"
  : `Approved by you · ${props.count} ${props.count === 1 ? "approval" : "approvals"}`);
</script>

<template>
  <Badge as="span" variant="secondary" class="gap-1 bg-emerald-100 px-1 text-emerald-950 tabular-nums dark:bg-emerald-900 dark:text-emerald-100" v-bind="{ [hintAttribute]: label }">
    <Check aria-hidden="true" class="size-3" />
    <span v-if="count !== undefined" aria-hidden="true">{{ count }}</span>
    <span class="sr-only">{{ label }}</span>
  </Badge>
</template>
