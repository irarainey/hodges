<script setup lang="ts">
import { useMediaQuery } from "@vueuse/core";
import type { FileReport } from "@workspace/core/contracts";
import type { FilePatch } from "@workspace/core/file-change";
import { computed, ref, shallowRef, watch } from "vue";
import { type DiffAnnotation, patchAnnotations } from "../diff/annotations";
import { splitHunks } from "../diff/hunks";
import type { showHunk } from "../diff/monaco";
import ReviewProgress from "./ReviewProgress.vue";

const props = defineProps<{
  change: FilePatch;
  report?: FileReport;
}>();
const parsed = computed(() => splitHunks(props.change.patch));
const notes = computed(() => patchAnnotations(props.change.patch, props.report));
const rows = computed(() => {
  const lines = props.change.patch.split("\n").map((text) => ({
    text, marked: false, notes: [] as DiffAnnotation[],
  }));
  for (const note of notes.value) {
    for (const i of note.patchLines) lines[i].marked = true;
    lines[note.patchLines[note.patchLines.length - 1]].notes.push(note);
  }
  return lines;
});
const narrow = useMediaQuery("(max-width: 760px)");
const preference = ref<"split" | "unified">();
const mode = computed(
  () => preference.value ?? (narrow.value ? "unified" : "split"),
);
const index = ref(0);
const hunk = computed(() => parsed.value.hunks[index.value]);
const visibleNotes = computed(() => notes.value.filter((note) => note.hunk === hunk.value?.id));
const host = ref<HTMLElement>();
const unified = ref<HTMLElement>();
const view = shallowRef<ReturnType<typeof showHunk>>();
const target = shallowRef<DiffAnnotation>();
const loading = ref(false);
const failed = ref(false);

watch(
  [host, hunk],
  async ([element, chunk], _, onCleanup) => {
    if (!element || !chunk) return;
    let current = true;
    onCleanup(() => {
      current = false;
      view.value?.dispose();
      view.value = undefined;
    });
    loading.value = true;
    try {
      const { showHunk } = await import("../diff/monaco");
      if (current)
        view.value = showHunk(
          element,
          chunk,
          props.change.previousPath ?? props.change.path,
          props.change.path,
        );
    } catch {
      if (current) {
        failed.value = true;
        preference.value = "unified";
      }
    } finally {
      if (current) loading.value = false;
    }
  },
  { flush: "post" },
);

watch([view, visibleNotes], ([editor, items]) => editor?.annotate(items), { flush: "post" });

function splitBlock(note: DiffAnnotation) {
  return parsed.value.hunks.findIndex(({ id }) => id === note.hunk);
}
function goTo(note: DiffAnnotation) {
  const block = splitBlock(note);
  if (mode.value === "split" && block >= 0) index.value = block;
  else preference.value = "unified";
  target.value = note;
}
// A jump may require mounting the unified diff or loading another Monaco hunk.
watch([target, view, mode, unified, notes], () => {
  const note = target.value;
  if (!note) return;
  if (notes.value.includes(note)) {
    if (mode.value === "split" && hunk.value) {
      if (view.value?.hunk !== hunk.value) return;
      if (note.hunk === hunk.value.id) view.value.reveal(note);
    } else {
      const element = unified.value?.querySelector<HTMLElement>(`[data-note="${note.id}"]`);
      if (!element) return;
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: "center" });
    }
  }
  target.value = undefined;
}, { flush: "post" });
</script>

<template>
  <div class="file-comparison">
    <div v-if="hunk" class="comparison-tools">
        <fieldset class="segmented">
          <legend class="sr-only">Comparison layout</legend>
          <button
            type="button"
            :aria-pressed="mode === 'split'"
            @click="
              failed = false;
              preference = 'split';
            "
          >
            Side by side
          </button>
          <button
            type="button"
            :aria-pressed="mode === 'unified'"
            @click="preference = 'unified'"
          >
            Unified
          </button>
        </fieldset>
        <select
          v-if="mode === 'split' && parsed.hunks.length > 1"
          class="select-control block-select"
          v-model="index"
          aria-label="Change block"
        >
          <option v-for="(item, i) in parsed.hunks" :key="i" :value="i">
            Block {{ i + 1 }}/{{ parsed.hunks.length }} ·
            {{ item.before.count ? item.before.start : "—" }} →
            {{ item.after.count ? item.after.start : "—" }}
          </option>
        </select>
    </div>
    <nav v-if="notes.length" class="note-nav" aria-label="Local review notes">
      <strong>Local review notes</strong>
      <button v-for="note in notes" :key="note.id" type="button"
        :aria-label="`Go to ${note.location}. ${note.title}. ${note.comment}`"
        :title="`${note.title}: ${note.comment}`" @click="goTo(note)">
        {{ note.location }} · {{ note.title }}<template v-if="mode === 'split' && hunk && splitBlock(note) < 0"> · Unified</template>
      </button>
    </nav>
    <p v-if="failed" role="alert">
      The side-by-side editor could not load. Showing the unified diff instead.
    </p>
    <p v-if="!hunk">
      This preview has no complete change block to compare side by side. Showing
      the unified diff.
    </p>
    <template v-if="mode === 'split' && hunk">
      <p v-if="parsed.incomplete">
        Only complete change blocks are shown side by side. Choose Unified to
        see the entire available patch.
      </p>
      <div class="comparison-labels">
        <span
          ><strong>Before</strong> ·
          {{ change.previousPath ?? change.path }}</span
        >
        <span><strong>After</strong> · {{ change.path }}</span>
      </div>
      <ReviewProgress v-if="loading" label="Loading code comparison…" />
      <div ref="host" class="monaco-comparison" />
    </template>
    <div v-else ref="unified" class="file-diff">
      <template v-for="({ text, marked, notes: attached }, i) in rows" :key="i">
        <pre :class="{ added: text.startsWith('+'), removed: text.startsWith('-'), hunk: text.startsWith('@@'), 'annotated-line': marked }"><code>{{ text || " " }}</code></pre>
        <p v-for="note in attached" :key="note.id" :data-note="note.id" tabindex="-1" class="diff-note">
          <strong>{{ note.location }} · {{ note.title }}</strong> {{ note.comment }}
        </p>
      </template>
    </div>
  </div>
</template>
