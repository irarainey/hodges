<script setup lang="ts">
import type { FilePatch } from "@workspace/core/file-change";
import { computed, ref, watch } from "vue";
import { splitHunks } from "../diff/hunks";

const props = defineProps<{ change: FilePatch }>();
const parsed = computed(() => splitHunks(props.change.patch));
const mode = ref<"split" | "unified">("split");
const index = ref(0);
const hunk = computed(() => parsed.value.hunks[index.value]);
const host = ref<HTMLElement>();
const loading = ref(false);
const failed = ref(false);

watch([host, hunk], async ([element, chunk], _, onCleanup) => {
  if (!element || !chunk) return;
  let current = true;
  let dispose: (() => void) | undefined;
  onCleanup(() => { current = false; dispose?.(); });
  loading.value = true;
  try {
    const { showHunk } = await import("../diff/monaco");
    if (current) dispose = showHunk(element, chunk, props.change.previousPath ?? props.change.path, props.change.path);
  } catch {
    if (current) {
      failed.value = true;
      mode.value = "unified";
    }
  } finally {
    if (current) loading.value = false;
  }
}, { flush: "post" });
</script>

<template>
  <div class="file-comparison">
    <fieldset v-if="hunk" class="actions">
      <legend>Comparison layout</legend>
      <button type="button" class="secondary" :aria-pressed="mode === 'split'"
        @click="failed = false; mode = 'split'">Side by side</button>
      <button type="button" class="secondary" :aria-pressed="mode === 'unified'"
        @click="mode = 'unified'">Unified</button>
    </fieldset>
    <p v-if="failed" role="alert">The side-by-side editor could not load. Showing the unified diff instead.</p>
    <p v-if="!hunk">This preview has no complete change block to compare side by side. Showing the unified diff.</p>
    <template v-if="mode === 'split' && hunk">
      <p v-if="parsed.incomplete">Only complete change blocks are shown side by side. Choose Unified to see the entire available patch.</p>
      <label v-if="parsed.hunks.length > 1">Change block
        <select v-model="index">
          <option v-for="(item, i) in parsed.hunks" :key="i" :value="i">
            {{ i + 1 }} of {{ parsed.hunks.length }} · Before {{ item.before.count ? item.before.start : "—" }} / After {{ item.after.count ? item.after.start : "—" }}
          </option>
        </select>
      </label>
      <div class="comparison-labels">
        <span><strong>Before</strong> · {{ change.previousPath ?? change.path }}</span>
        <span><strong>After</strong> · {{ change.path }}</span>
      </div>
      <p v-if="loading" role="status">Loading code comparison…</p>
      <div ref="host" class="monaco-comparison" />
    </template>
    <pre v-else class="file-diff"><code><span
      v-for="(line, i) in change.patch.split('\n')" :key="i"
      :class="{ added: line.startsWith('+'), removed: line.startsWith('-'), hunk: line.startsWith('@@') }">{{ i ? "\n" : "" }}{{ line }}</span></code></pre>
  </div>
</template>
