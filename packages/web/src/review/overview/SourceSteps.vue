<script setup lang="ts">
import { ArrowLeft, ChevronLeft, ChevronRight, Pin } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { rangeLabel, useOverviewSources } from "./source-navigation";

defineProps<{ missingBlock: boolean }>();
const navigation = useOverviewSources();
const step = computed(() => navigation?.current.value);
</script>

<template>
  <nav v-if="navigation && step" aria-label="Evidence for this change" tabindex="-1"
    class="source-steps sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 border border-primary/60 bg-(--selected) px-4 py-3 text-xs shadow-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
    <div class="min-w-0 grow basis-56 space-y-1 wrap-anywhere" aria-live="polite">
      <p class="flex items-center gap-1 font-semibold text-primary">
        <Pin aria-hidden="true" class="size-3.5 shrink-0" />
        <span class="sr-only">Pinned navigation: </span>
        <span class="truncate" :title="step.heading">{{ step.heading || "Following this change" }}</span>
      </p>
      <p v-if="step.label" class="line-clamp-2" :title="step.label">{{ step.label }}</p>
      <div class="flex flex-wrap items-baseline gap-x-2">
        <code class="max-w-full truncate text-muted-foreground" :title="step.path">{{ step.path }}</code>
        <span v-if="step.hunk" class="tabular-nums">{{ rangeLabel(step.hunk, step.line) }}</span>
      </div>
      <p v-if="missingBlock" class="text-muted-foreground">{{ step.line ? "These lines are not in the displayed diff." : "This block is not in the displayed diff." }} Showing the file instead.</p>
    </div>
    <div v-if="step.total > 1" class="flex items-center gap-1">
      <Button type="button" :variant="step.previous ? 'accent' : 'quiet'" size="xs" :disabled="!step.previous"
        @click="navigation.move('previous')"><ChevronLeft aria-hidden="true" />Previous</Button>
      <span class="tabular-nums" role="status">{{ step.offset + 1 }} of {{ step.total }}</span>
      <Button type="button" :variant="step.next ? 'default' : 'quiet'" size="xs" :disabled="!step.next"
        @click="navigation.move('next')">Next<ChevronRight aria-hidden="true" /></Button>
    </div>
    <Button type="button" size="xs" :variant="step.next ? 'accent' : 'default'" @click="navigation.back">
      <ArrowLeft aria-hidden="true" />Back to overview
    </Button>
  </nav>
</template>
