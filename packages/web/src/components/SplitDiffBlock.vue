<script setup lang="ts">
import { useIntersectionObserver } from "@vueuse/core";
import type { DiffLineRange } from "@workspace/core/repositories";
import { computed, ref, shallowRef, watch } from "vue";
import type { DiffAnnotation } from "../diff/annotations";
import type { createDiffSelection } from "../diff/comment-drag";
import type { DiffHunk } from "../diff/hunks";
import type { CommentMenuRequest } from "../diff/line-comments";
import type { showHunk } from "../diff/monaco";

const props = defineProps<{
  hunk: DiffHunk;
  selection: ReturnType<typeof createDiffSelection>;
  oldPath: string;
  newPath: string;
  notes: DiffAnnotation[];
}>();
const emit = defineEmits<{ failed: []; commentMenu: [request: CommentMenuRequest]; openLine: [location: DiffLineRange]; navigate: [id: number] }>();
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
watch([host, nearby, () => props.hunk], async ([element, active, hunk], _, onCleanup) => {
  if (!element || !active) return;
  let current = true;
  onCleanup(() => {
    current = false;
    editor.value?.dispose();
    editor.value = undefined;
  });
  try {
    const { showHunk } = await import("../diff/monaco");
    if (current) editor.value = showHunk(element, hunk, props.oldPath, props.newPath, props.selection,
      request => emit("commentMenu", request), location => emit("openLine", location));
  } catch {
    if (current) emit("failed");
  }
}, { flush: "post" });
watch([editor, () => props.notes], ([view, items]) => view?.annotate(items, id => emit("navigate", id)), { flush: "post" });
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
      :style="{ height: `${(Math.max(hunk.before.count, hunk.after.count) + 1) * 20}px` }"
    ></div>
    <div v-if="!editor" class="block-preview">
      <pre>{{ hunk.before.text }}</pre><pre>{{ hunk.after.text }}</pre>
    </div>
  </div>
</template>
