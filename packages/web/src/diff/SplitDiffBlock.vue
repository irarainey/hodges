<script setup lang="ts">
import { useIntersectionObserver } from "@vueuse/core";
import type { InlineComment } from "@workspace/core/contracts";
import type { ChangedRange } from "@workspace/core/diff-lines";
import type { DiffLineRange } from "@workspace/core/repositories";
import { computed, ref, shallowRef, watch } from "vue";
import type { DiffAnnotation } from "./annotations";
import type { createDiffSelection } from "./comment-drag";
import type { showHunk } from "./editor/monaco";
import type { DiffHunk } from "./hunks";
import type { CommentMenuRequest } from "./line-comments";

const props = defineProps<{
  hunk: DiffHunk;
  sourceRange?: ChangedRange;
  selection: ReturnType<typeof createDiffSelection>;
  commentLabel?: string;
  oldPath: string;
  newPath: string;
  notes: DiffAnnotation[];
  comments: InlineComment[];
  commentZones: Map<HTMLElement, InlineComment[]>;
}>();
const emit = defineEmits<{ failed: [cause: unknown]; commentMenu: [request: CommentMenuRequest]; openLine: [location: DiffLineRange]; navigate: [id: number]; sourceReady: [] }>();
const host = ref<HTMLElement>();
const nearby = ref(false);
const editor = shallowRef<ReturnType<typeof showHunk>>();
const pending = shallowRef<DiffAnnotation>();
useIntersectionObserver(
  host,
  ([entry]) => { nearby.value = entry.isIntersecting; },
  {
    root: computed(() => host.value?.closest<HTMLElement>(".detail-pane")),
    rootMargin: "500px 0px",
  },
);
const active = computed(() => nearby.value || !!props.sourceRange);
watch([host, active, () => props.hunk], async ([element, active, hunk], _, onCleanup) => {
  if (!element || !active) return;
  let current = true;
  onCleanup(() => {
    current = false;
    editor.value?.dispose();
    editor.value = undefined;
  });
  try {
    const { showHunk } = await import("./editor/monaco");
    if (current) editor.value = showHunk(element, hunk, props.oldPath, props.newPath, props.selection, props.commentLabel,
      request => emit("commentMenu", request), location => emit("openLine", location), props.commentZones);
  } catch (error) {
    if (current) emit("failed", error);
  }
}, { flush: "post" });
watch([editor, () => props.notes, () => props.comments], ([view, notes, comments]) => view?.annotate(notes, comments, id => emit("navigate", id)), { flush: "post" });
const sourceOffset = ref<number>();
watch([editor, () => props.sourceRange], async ([view, range], _, cleanup) => {
  sourceOffset.value = undefined;
  if (!view || !range) return;
  const marker = view.markSource(range);
  let current = true;
  cleanup(() => { current = false; marker.clear(); });
  await marker.ready;
  if (current) {
    sourceOffset.value = marker.top();
    emit("sourceReady");
  }
}, { flush: "post" });
watch([editor, pending], ([view, note]) => {
  if (view && note) {
    view.reveal(note);
    pending.value = undefined;
  }
}, { flush: "post" });

function reveal(note: DiffAnnotation) {
  host.value?.scrollIntoView({ block: "nearest" });
  nearby.value = true;
  pending.value = note;
}
defineExpose({ id: props.hunk.id, reveal });
</script>

<template>
  <div class="split-block">
    <div class="block-range"><code>{{ hunk.header }}</code></div>
    <div
      ref="host"
      class="monaco-comparison"
      :data-source-offset="sourceRange ? sourceOffset ?? (sourceRange.startLine - hunk[sourceRange.side].start) * 20 : undefined"
      :style="{ height: `${(Math.max(hunk.before.count, hunk.after.count) + 1) * 20}px` }"
    ></div>
    <div v-if="!editor" class="block-preview">
      <pre>{{ hunk.before.text }}</pre><pre>{{ hunk.after.text }}</pre>
    </div>
  </div>
</template>
