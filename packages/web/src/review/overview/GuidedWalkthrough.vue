<script setup lang="ts">
import type { Walkthrough } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import { sourceLineUrl } from "@workspace/core/repositories";
import { computed, nextTick, shallowRef, useTemplateRef, watch } from "vue";
import { Button } from "@/components/ui/button";
import { webPullActivity } from "../../api/activity";
import ReviewProgress from "../reports/ReviewProgress.vue";
import { useWalkthroughStep } from "./walkthrough";

const props = defineProps<{ walkthrough: Walkthrough; repository: string; number: number; preview: (path: string) => Promise<FileChange> }>();
const { index, view, select, reset } = useWalkthroughStep(props);
const details = useTemplateRef("details");
const evidence = useTemplateRef("evidence");
const origin = shallowRef<HTMLElement>();
watch(() => [props.walkthrough, props.preview], () => { reset(); origin.value = undefined; }, { flush: "sync" });
const step = computed(() => index.value === undefined ? undefined : props.walkthrough.steps[index.value]);
const labels = { before: "Before", after: "After", context: "Unchanged context", source: "Reviewed source", unchanged: "Unchanged file" };
function toggle(event: Event) {
  if (!(event.currentTarget instanceof HTMLDetailsElement)) return;
  if (!event.currentTarget.open) { reset(); origin.value = undefined; }
  webPullActivity("toggleWalkthrough", props.repository, props.number)("completed");
}
async function inspect(i: number, from: HTMLElement) {
  if (!props.walkthrough.steps[i]) return;
  origin.value = from;
  if (details.value) details.value.open = true;
  const loading = select(i);
  await nextTick();
  if (origin.value === from && details.value?.open) evidence.value?.focus();
  await loading;
}
function returnToOverview() {
  origin.value?.focus();
  if (details.value) details.value.open = false;
  reset();
  origin.value = undefined;
}
defineExpose({ inspect });
</script>

<template>
  <details ref="details" @toggle="toggle">
    <summary class="font-bold">Walk through this change</summary>
    <ol class="my-2 grid gap-1">
      <li v-for="(item, i) in walkthrough.steps" :key="i">
        <button type="button" class="text-left text-primary underline underline-offset-2" :aria-current="i === index ? 'step' : undefined" @click="select(i)">{{ i + 1 }}. {{ item.title }}</button>
      </li>
    </ol>
    <section v-if="step && index !== undefined" ref="evidence" tabindex="-1" class="grid min-w-0 gap-2 rounded-md border border-border p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" aria-label="Walkthrough evidence">
      <h4 aria-live="polite" class="font-semibold">Step {{ index + 1 }} of {{ walkthrough.steps.length }}: {{ step.title }}</h4>
      <p>{{ step.explanation }}</p>
      <p class="wrap-anywhere text-xs text-muted-foreground">{{ labels[step.side] }} · <code>{{ step.path }}:{{ step.line }}</code></p>
      <ReviewProgress v-if="view?.kind === 'loading'" label="Loading reviewed lines…" />
      <figure v-else-if="view?.kind === 'diff'" class="min-w-0 overflow-x-auto rounded-sm bg-muted p-2">
        <figcaption class="mb-1 text-xs text-muted-foreground">Reviewed diff · Before / After line numbers</figcaption>
        <pre v-for="(row, r) in view.rows" :key="r" :class="{ 'bg-primary/10 font-semibold': row.selected }"><span v-if="row.selected" class="sr-only">Selected line: </span><span aria-hidden="true">{{ row.selected ? '›' : ' ' }}</span> <span class="text-muted-foreground">{{ String(row.before ?? '').padStart(4) }} {{ String(row.after ?? '').padStart(4) }}</span>  {{ row.text }}</pre>
      </figure>
      <a v-else-if="view?.kind === 'source'" :href="sourceLineUrl(repository, walkthrough.head, step.path, step.line)" class="text-primary underline" target="_blank" rel="noopener noreferrer">Open line {{ step.line }} at the reviewed commit</a>
      <p v-else-if="view?.kind === 'outside'">This line is outside the available excerpt. <a :href="view.href" class="text-primary underline" target="_blank" rel="noopener noreferrer">Open the reviewed line on the repository website</a>.</p>
      <p v-else-if="view?.kind === 'error'" role="alert">{{ view.message }} <Button type="button" size="xs" variant="outline" @click="select(index)">Retry</Button></p>
      <nav class="flex flex-wrap gap-2" aria-label="Walkthrough steps">
        <Button type="button" size="xs" variant="outline" :disabled="index === 0" @click="select(index - 1)">Previous step</Button>
        <Button type="button" size="xs" variant="outline" :disabled="index + 1 === walkthrough.steps.length" @click="select(index + 1)">Next step</Button>
        <Button v-if="origin" type="button" size="xs" variant="outline" @click="returnToOverview">Return to overview point</Button>
      </nav>
    </section>
  </details>
  <p v-if="walkthrough.gap" class="mt-2 text-sm"><strong>Not verified:</strong> {{ walkthrough.gap }}</p>
</template>
