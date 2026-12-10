<script setup lang="ts">
import { ArrowDown, ArrowUp, TriangleAlert } from "@lucide/vue";
import { Button } from "@/components/ui/button";
import CopyButton from "../content/CopyButton.vue";
import type { DiffAnnotation } from "./annotations";

defineProps<{ note: DiffAnnotation }>();
defineEmits<{ navigate: [id: number] }>();
</script>

<template>
  <article class="diff-note" :aria-label="`Hodges review note ${note.id + 1} of ${note.total}: ${note.location}. ${note.title}`" :data-note="note.id" tabindex="-1">
    <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <strong class="inline-flex items-center gap-1"><TriangleAlert aria-hidden="true" class="size-3.5" />Hodges review note</strong>
        <span>{{ note.location }} · {{ note.title }}</span>
      </div>
      <div class="inline-flex items-center gap-0.5">
        <template v-if="note.total > 1">
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Previous review note" title="Previous review note"
            :disabled="note.id === 0" @click="$emit('navigate', note.id - 1)"><ArrowUp aria-hidden="true" /></Button>
          <span class="tabular-nums">{{ note.id + 1 }} / {{ note.total }}</span>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Next review note" title="Next review note"
            :disabled="note.id + 1 === note.total" @click="$emit('navigate', note.id + 1)"><ArrowDown aria-hidden="true" /></Button>
        </template>
        <CopyButton :text="note.copyText" :label="`Copy review note at ${note.location}`" />
      </div>
    </div>
    <p class="cursor-text select-text">{{ note.comment }}</p>
  </article>
</template>
