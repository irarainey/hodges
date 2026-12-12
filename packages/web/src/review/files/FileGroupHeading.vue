<script setup lang="ts">
import { ChevronRight } from "@lucide/vue";
import { Badge } from "@/components/ui/badge";
import type { RankedGroup } from "./file-list";

defineProps<{ group: RankedGroup & { collapsed: boolean } }>();
defineEmits<{ toggle: [] }>();
</script>

<template>
  <h3>
    <button type="button" class="flex w-full items-center gap-2 text-left" :aria-expanded="!group.collapsed" @click="$emit('toggle')">
      <ChevronRight class="size-4" :class="{ 'rotate-90': !group.collapsed }" aria-hidden="true" />
      {{ group.label }}
      <Badge variant="secondary">{{ group.ranked.length }}<span class="sr-only"> {{ group.ranked.length === 1 ? "file" : "files" }}</span></Badge>
    </button>
  </h3>
</template>
