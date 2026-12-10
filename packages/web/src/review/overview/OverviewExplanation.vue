<script setup lang="ts">
import type { Walkthrough } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { computed, useTemplateRef } from "vue";
import MarkdownText from "../../content/MarkdownText";
import GuidedWalkthrough from "./GuidedWalkthrough.vue";

const props = defineProps<{ summary: string; walkthrough: Walkthrough; repository: string; number: number; preview: (path: string) => Promise<FileChange> }>();
const walkthroughView = useTemplateRef("walkthroughView");
const lines = computed(() => props.summary.split(/\r?\n/u).flatMap((line, i) => line.trim() ? [i] : []));
function stepFor(start: number, end: number) {
  return props.walkthrough.steps.findIndex((step) => {
    const line = step.summaryLine === undefined ? undefined : lines.value[step.summaryLine];
    return line !== undefined && line >= start && line < end;
  });
}
function inspect(start: number, end: number, event: Event) {
  if (event.currentTarget instanceof HTMLElement)
    void walkthroughView.value?.inspect(stepFor(start, end), event.currentTarget);
}
</script>

<template>
  <MarkdownText :text="summary" reflow>
    <template #afterBlock="{ start, end }">
      <button v-if="stepFor(start, end) !== -1" type="button" class="ml-1 text-xs text-primary underline underline-offset-2" @click="inspect(start, end, $event)">Inspect change<span class="sr-only">: {{ walkthrough.steps[stepFor(start, end)].title }}</span></button>
    </template>
  </MarkdownText>
  <GuidedWalkthrough ref="walkthroughView" :walkthrough="walkthrough" :repository="repository" :number="number" :preview="preview" />
</template>
