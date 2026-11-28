<script setup lang="ts">
import type { ReviewChatSummary } from "@workspace/core/contracts";
import { Button } from "@/components/ui/button";

defineProps<{ threads: ReviewChatSummary[] }>();
defineEmits<{ open: [id: string] }>();
</script>

<template>
  <ul class="mt-3 grid gap-2">
    <li v-for="item in threads" :key="item.id">
      <Button type="button" size="sm" variant="outline" class="h-auto w-full flex-wrap justify-between gap-x-3 whitespace-normal py-2 text-left" @click="$emit('open', item.id)">
        <span class="min-w-0 wrap-anywhere">{{ item.label }}</span>
        <time class="muted font-normal" :datetime="new Date(item.updatedAt).toISOString()">{{ new Date(item.updatedAt).toLocaleString() }}</time>
      </Button>
    </li>
  </ul>
</template>
