<script setup lang="ts">
import { ChevronRight } from "@lucide/vue";
import { type OverviewSources, splitOverviewSummary } from "@workspace/core/contracts";
import { computed, onMounted, ref, useTemplateRef, watch } from "vue";
import { webActivity } from "../../api/activity";
import MarkdownText from "../../content/MarkdownText";
import { useOverviewSources } from "./source-navigation";

const props = defineProps<{ text: string; sources: OverviewSources }>();
const navigation = useOverviewSources();
const content = computed(() => {
  const { opening, sections } = splitOverviewSummary(props.text);
  return {
    opening,
    sections: sections.map((text, index) => {
      const count = props.sources.sections[index]?.paths.length;
      const heading = count ? /^### (.+)\r?\n/u.exec(text) : null;
      return { heading: heading?.[1], count, body: heading ? text.slice(heading[0].length) : text };
    }),
  };
});
const root = useTemplateRef<HTMLElement>("root");
const expanded = ref(new Set<number>());
const unavailable = computed(() => navigation?.unavailable(props.sources.revision));
let sentences: Intl.Segmenter | undefined;
function description(path: string) {
  const summary = navigation?.describe(path);
  const first = summary?.split("\n").find(line => line.trim())?.replace(/^- /u, "");
  if (!first) return;
  sentences ??= new Intl.Segmenter("en", { granularity: "sentence" });
  return sentences.segment(first).containing(0)?.segment;
}
function sourceRows(index: number) {
  return props.sources.sections[index].paths.map(path => {
    const reason = unavailable.value ?? navigation?.unavailable(props.sources.revision, path);
    return { path, reason, excerpt: reason ? undefined : description(path) };
  });
}
function isOpen(index: number) {
  return expanded.value.has(index) || navigation?.returnSection.value === index;
}
function toggled(event: Event, index: number) {
  if (!(event.currentTarget instanceof HTMLDetailsElement)) return;
  if (event.currentTarget.open) expanded.value.add(index);
  else expanded.value.delete(index);
  webActivity("toggleOverviewSources")("completed");
}
function restoreFocus() {
  if (!navigation || navigation.returnSection.value === undefined) return;
  const index = navigation.returnSection.value;
  const summary = root.value?.querySelector<HTMLElement>(`[data-source-section="${index}"] > summary`);
  if (!summary) return;
  expanded.value.add(index);
  summary.focus();
  navigation.returnSection.value = undefined;
}
onMounted(restoreFocus);
watch(() => navigation?.returnSection.value, restoreFocus, { flush: "post" });
watch(() => props.sources, () => expanded.value.clear());
</script>

<template>
  <div ref="root" class="overview-narrative">
    <MarkdownText v-if="content.opening" :text="content.opening" reflow />
    <div v-for="({ heading, body, count }, index) in content.sections" :key="index" class="overview-change">
      <details v-if="heading" class="overview-sources group/sources"
        :data-source-section="index" :open="isOpen(index)" @toggle="toggled($event, index)">
        <summary class="list-none rounded-sm hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          <h3>
            <MarkdownText :text="heading" inline />
            <span class="ms-2 inline-flex items-center gap-1 whitespace-nowrap text-xs font-normal text-muted-foreground group-hover/sources:text-primary">
              <ChevronRight aria-hidden="true" class="size-3 group-open/sources:rotate-90" />
              Sources <span aria-hidden="true">&middot; {{ count }}</span>
              <span class="sr-only">{{ count }} {{ count === 1 ? "file" : "files" }}</span>
            </span>
          </h3>
        </summary>
        <div v-if="isOpen(index)" class="mt-2 rounded-md border border-border/70 bg-background/60 text-xs text-muted-foreground">
          <p v-if="unavailable" class="px-2 pt-1">{{ unavailable }}</p>
          <ul class="mx-2 divide-y divide-border/60" aria-label="Supporting changed files">
            <li v-for="{ path, reason, excerpt } in sourceRows(index)" :key="path" class="py-1">
              <p v-if="excerpt" class="mb-0.5 line-clamp-2 wrap-anywhere">{{ excerpt }}</p>
              <button type="button" class="max-w-full rounded-sm text-left text-primary underline decoration-primary/40 underline-offset-2 disabled:cursor-default disabled:text-muted-foreground disabled:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                :disabled="!navigation || !!reason" :title="reason"
                :aria-label="`Open changes in ${path}`" @click="navigation?.open(path, index, sources.revision)">
                <code class="wrap-anywhere whitespace-pre-wrap">{{ path }}</code>
              </button>
              <p v-if="!unavailable && reason" class="mt-0.5">{{ reason }}</p>
            </li>
          </ul>
        </div>
      </details>
      <MarkdownText :text="body" reflow />
    </div>
  </div>
</template>
