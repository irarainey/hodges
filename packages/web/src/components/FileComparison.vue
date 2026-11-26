<script setup lang="ts">
import { useMediaQuery } from "@vueuse/core";
import type { FilePatch } from "@workspace/core/file-change";
import { computed, ref, watch } from "vue";
import { splitHunks } from "../diff/hunks";
import ReviewProgress from "./ReviewProgress.vue";

const props = defineProps<{
  change: FilePatch;
}>();
const parsed = computed(() => splitHunks(props.change.patch));
const narrow = useMediaQuery("(max-width: 760px)");
const preference = ref<"split" | "unified">();
const mode = computed(
  () => preference.value ?? (narrow.value ? "unified" : "split"),
);
const index = ref(0);
const hunk = computed(() => parsed.value.hunks[index.value]);
const host = ref<HTMLElement>();
const loading = ref(false);
const failed = ref(false);

watch(
  [host, hunk],
  async ([element, chunk], _, onCleanup) => {
    if (!element || !chunk) return;
    let current = true;
    let dispose: (() => void) | undefined;
    onCleanup(() => {
      current = false;
      dispose?.();
    });
    loading.value = true;
    try {
      const { showHunk } = await import("../diff/monaco");
      if (current)
        dispose = showHunk(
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
    <pre v-else class="file-diff"><code><span
      v-for="(line, i) in change.patch.split('\n')" :key="i"
      :class="{ added: line.startsWith('+'), removed: line.startsWith('-'), hunk: line.startsWith('@@') }">{{ i ? "\n" : "" }}{{ line }}</span></code></pre>
  </div>
</template>
