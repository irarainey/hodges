<script setup lang="ts">
import { MessageSquare } from "@lucide/vue";
import { useEventListener } from "@vueuse/core";
import type { FileReport } from "@workspace/core/contracts";
import { sourceDiffLines } from "@workspace/core/diff-lines";
import type { FilePatch } from "@workspace/core/file-change";
import { type DiffLineRange, preparePullDiffLink } from "@workspace/core/repositories";
import { computed, ref, shallowRef, useTemplateRef, watch } from "vue";
import { type DiffAnnotation, patchAnnotations } from "../diff/annotations";
import { bindCommentDrag } from "../diff/comment-drag";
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
const azure = computed(() => props.pullUrl.startsWith("https://dev.azure.com/"));
const linkFor = shallowRef<(location: DiffLineRange) => string>();
const linkError = ref("");
watch(() => [props.pullUrl, props.change.path] as const, async ([pull, path], _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  selectionNotice.value = "";
  linkFor.value = undefined;
  linkError.value = "";
  try {
    // Prepare the file hash before a click so opening the website keeps browser user activation.
    const link = await preparePullDiffLink(pull, path);
    if (current) linkFor.value = link;
  } catch {
    if (current) linkError.value = "Line link unavailable. Find the file and lines on the PR.";
  }
}, { immediate: true, flush: "sync" });
function openLine(location: DiffLineRange) {
  if (!linkFor.value && !linkError.value) {
    selectionNotice.value = "The file link is loading. Try again in a moment.";
    return;
  }
  const lines = location.start === location.end ? `line ${location.start}` : `lines ${location.start}–${location.end}`;
  selectionNotice.value = azure.value
    ? `On Azure DevOps, use the comment button beside ${location.side === "before" ? "Before" : "After"} ${lines}.` : "";
  window.open(linkFor.value?.(location) ?? props.pullUrl, "_blank", "noopener,noreferrer");
}
function selectedLocation(line: HTMLElement) {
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
      if (clicked > last) first = last = clicked;
    }
  }
  const location = unifiedLocation(coordinates.value, first, last);
  if (!location) {
    selectionNotice.value = "Select lines on one side of a single change block to add a comment.";
    return;
  }
  selectionNotice.value = "";
  return location;
}
function openUnifiedLine(row: number) {
  const line = root.value?.querySelector<HTMLElement>(`[data-patch-row="${row}"]`);
  const location = line && selectedLocation(line);
  if (location) openLine(location);
}
function unifiedMenu(event: MouseEvent) {
  const line = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-patch-row]") : null;
  if (!line || !coordinates.value.has(Number(line.dataset.patchRow))) return;
  event.preventDefault();
  const location = selectedLocation(line);
  if (!location) return;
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
watch(root, (element, _, cleanup) => {
  if (!element) return;
  const drag = bindCommentDrag(element, (event, starting) => {
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const row = hit?.closest<HTMLElement>("[data-patch-row]");
    if (!row || !element.contains(row) || (starting && !hit?.closest("button:enabled"))) return;
    return Number(row.dataset.patchRow);
  }, (anchor, row) => {
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    if (row === undefined) return;
    const first = Math.min(anchor, row), last = Math.max(anchor, row);
    const code = (i: number) => element.querySelector(`[data-patch-row="${i}"] pre code`);
    const start = code(first), end = code(last);
    if (!start || !end) return;
    const range = document.createRange();
    range.setStart(start, 0);
    range.setEnd(end, end.childNodes.length);
    selection.addRange(range);
  }, openUnifiedLine);
  cleanup(drag.dispose);
}, { flush: "post" });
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
    <LineCommentMenu ref="commentMenu" :pull="pullUrl" :link-for="linkFor" />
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
    <p class="muted text-xs">Drag to select lines, then click a comment icon.<template v-if="azure"> On Azure DevOps, click the comment button in the PR diff to start writing.</template></p>
    <nav v-if="notes.length" class="note-nav" aria-label="Local review notes">
      <strong>Local review notes</strong>
      <button v-for="note in notes" :key="note.id" type="button"
        :aria-label="`Go to ${note.location}. ${note.title}. ${note.comment}`"
        :title="`${note.title}: ${note.comment}`" @click="goTo(note)">
        {{ note.location }} · {{ note.title }}
      </button>
    </nav>
    <p v-if="selectionNotice" role="status" class="notice">{{ selectionNotice }}</p>
    <p v-if="linkError" role="status" class="notice">{{ linkError }}</p>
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
        @open-line="openLine"
        @failed="showUnifiedOnFailure"
      />
      <div v-else class="file-diff">
        <p v-if="split" class="muted">Unified excerpt</p>
        <template v-for="({ text, marked, notes: attached }, i) in rows.slice(block.offset, block.offset + block.length)" :key="i">
          <div class="unified-row" :data-patch-row="block.offset + i">
            <button v-if="coordinates.has(block.offset + i)" type="button" :disabled="!linkFor && !linkError" aria-label="Comment on this line or selection on the PR website" title="Comment on this line or selection on the PR website" @click="$event.detail === 0 && openUnifiedLine(block.offset + i)"><MessageSquare aria-hidden="true" /></button>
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
.unified-row button { position: absolute; inset: 0 auto auto 0; opacity: 0; color: var(--primary); touch-action: none; }
.unified-row button svg { width: 1rem; height: 1rem; }
.unified-row:hover button, .unified-row button:focus-visible { opacity: 1; }
</style>
