<script setup lang="ts">
import { MessageSquare } from "@lucide/vue";
import { useEventListener } from "@vueuse/core";
import type { FileReport } from "@workspace/core/contracts";
import { sourceDiffLines } from "@workspace/core/diff-lines";
import type { FilePatch } from "@workspace/core/file-change";
import { computed, ref, useTemplateRef } from "vue";
import { type DiffAnnotation, patchAnnotations } from "../diff/annotations";
import { splitHunks } from "../diff/hunks";
import { unifiedLocation } from "../diff/line-comments";
import { useWorkspace } from "../stores/workspace";
import DiffNote from "./DiffNote.vue";
import LineCommentMenu from "./LineCommentMenu.vue";
import SplitDiffBlock from "./SplitDiffBlock.vue";

const props = defineProps<{
  change: FilePatch;
  report?: FileReport;
  pullUrl: string;
}>();
const menu = useTemplateRef<InstanceType<typeof LineCommentMenu>>("commentMenu");
const coordinates = computed(() => sourceDiffLines(props.change.patch));
const selectionNotice = ref("");
function unifiedMenu(event: MouseEvent) {
  const line = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-patch-row]") : null;
  if (!line) return;
  const clicked = Number(line.dataset.patchRow);
  if (!coordinates.value.has(clicked)) return;
  let first = clicked, last = clicked;
  const selection = window.getSelection();
  if (selection?.rangeCount && !selection.isCollapsed) {
    const range = selection.getRangeAt(0);
    if (range.intersectsNode(line)) {
      const index = (node: Node) => {
        const row = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-patch-row]");
        return row && root.value?.contains(row) ? Number(row.dataset.patchRow) : NaN;
      };
      first = index(range.startContainer);
      last = index(range.endContainer);
      if (range.endOffset === 0 && last > first) last--;
    }
  }
  const location = unifiedLocation(coordinates.value, first, last);
  event.preventDefault();
  if (!location) {
    selectionNotice.value = "Select lines on one side of a single change block to add a comment.";
    return;
  }
  selectionNotice.value = "";
  const rect = line.getBoundingClientRect();
  menu.value?.open({ location, x: event.clientX || rect.left, y: event.clientY || rect.bottom });
}
const parsed = computed(() => splitHunks(props.change.patch));
const hasSplit = computed(() => parsed.value.some(block => block.hunk));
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
const workspace = useWorkspace();
const preference = ref<"split" | "unified">();
const mode = computed(
  () => preference.value ?? (workspace.narrow ? "unified" : "split"),
);
const root = ref<HTMLElement>();
useEventListener(root, "contextmenu", unifiedMenu);
const editors = useTemplateRef<InstanceType<typeof SplitDiffBlock>[]>("editors");
const failed = ref(false);
const split = computed(() => mode.value === "split" && hasSplit.value);
const blocks = computed(() => split.value
  ? parsed.value
  : [{ offset: 0, length: rows.value.length, hunk: undefined }]);
function showUnifiedOnFailure() {
  failed.value = true;
  preference.value = "unified";
}
function goTo(note: DiffAnnotation) {
  const block = editors.value?.find(({ id }) => id === note.hunk);
  if (block) return block.reveal(note);
  const element = root.value?.querySelector<HTMLElement>(`.file-diff [data-note="${note.id}"]`);
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: "center" });
}
</script>

<template>
  <div ref="root" class="file-comparison">
    <LineCommentMenu ref="commentMenu" :pull="pullUrl" :path="change.path" />
    <div v-if="hasSplit" class="comparison-tools">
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
    </div>
    <nav v-if="notes.length" class="note-nav" aria-label="Local review notes">
      <strong>Local review notes</strong>
      <button v-for="note in notes" :key="note.id" type="button"
        :aria-label="`Go to ${note.location}. ${note.title}. ${note.comment}`"
        :title="`${note.title}: ${note.comment}`" @click="goTo(note)">
        {{ note.location }} · {{ note.title }}
      </button>
    </nav>
    <p v-if="selectionNotice" role="status" class="notice">{{ selectionNotice }}</p>
    <p v-if="failed" role="alert">
      The side-by-side editor could not load. Showing the unified diff instead.
    </p>
    <p v-if="!hasSplit">
      This preview has no complete change block to compare side by side. Showing
      the unified diff.
    </p>
    <div v-if="split" class="comparison-labels">
      <span><strong>Before</strong> · {{ change.previousPath ?? change.path }}</span>
      <span><strong>After</strong> · {{ change.path }}</span>
    </div>
    <template v-for="block in blocks" :key="block.offset">
      <SplitDiffBlock
        v-if="block.hunk"
        ref="editors"
        :hunk="block.hunk"
        :old-path="change.previousPath ?? change.path"
        :new-path="change.path"
        :notes="notes.filter(note => note.hunk === block.hunk?.id)"
        @comment-menu="menu?.open($event)"
        @failed="showUnifiedOnFailure"
      />
      <div v-else class="file-diff">
        <p v-if="split" class="muted">Unified excerpt</p>
        <template v-for="({ text, marked, notes: attached }, i) in rows.slice(block.offset, block.offset + block.length)" :key="i">
          <div class="unified-row" :data-patch-row="block.offset + i">
            <button v-if="coordinates.has(block.offset + i)" type="button" aria-label="Add line comment on the PR website" title="Add line comment on the PR website" @click="unifiedMenu"><MessageSquare aria-hidden="true" /></button>
            <pre :class="{ added: text.startsWith('+'), removed: text.startsWith('-'), hunk: text.startsWith('@@'), 'annotated-line': marked }"><code>{{ text || " " }}</code></pre>
          </div>
          <DiffNote v-for="note in attached" :key="note.id" :note="note" />
        </template>

      </div>
    </template>
  </div>
</template>

<style scoped>
.unified-row { position: relative; padding-inline-start: 1.5rem; }
.unified-row button { position: absolute; inset: 0 auto auto 0; opacity: 0; color: var(--primary); }
.unified-row button svg { width: 1rem; height: 1rem; }
.unified-row:hover button, .unified-row button:focus-visible { opacity: 1; }
</style>
