<script setup lang="ts">
import type { PullReport as Assessment } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import { ref, watch } from "vue";
import { useApiClient } from "../api/injection";
import FileComparison from "./FileComparison.vue";
import PullReport from "./PullReport.vue";

const props = defineProps<{ repository: string; number: number; files: FileSummary[] }>();
const api = useApiClient();
const selected = ref<string>();
const retry = ref(0);
const change = ref<FileChange>();
const error = ref("");
const reports = new Map<string, Assessment>();

watch([selected, retry], async ([path], _, onCleanup) => {
  change.value = undefined;
  error.value = "";
  if (path === undefined) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const result = await api.getFileChange(props.repository, props.number, path, controller.signal);
    if (!controller.signal.aborted) change.value = result;
  } catch (cause) {
    if (!controller.signal.aborted)
      error.value = cause instanceof Error ? cause.message : "Could not load the file diff.";
  }
});
</script>

<template>
  <ul class="pr-items">
    <li v-for="file in files" :key="file.path">
      <button type="button" class="secondary file-toggle" :aria-expanded="selected === file.path"
        @click="selected = selected === file.path ? undefined : file.path">
        <span aria-hidden="true">{{ selected === file.path ? "▾" : "▸" }}</span>
        <span class="file-status">{{ file.status }}</span>
        <template v-if="file.previousPath"><code>{{ file.previousPath }}</code> → </template><code>{{ file.path }}</code>
      </button>
      <section v-if="selected === file.path" :aria-label="`Changes to ${file.path}`">
        <template v-if="error">
          <p role="alert">{{ error }}</p>
          <button type="button" class="secondary" @click="retry++">Retry diff</button>
        </template>
        <p v-else-if="!change" role="status">Loading file diff…</p>
        <p v-else-if="change.kind === 'unavailable'">{{ change.reason }}</p>
        <template v-else>
          <p v-if="change.partial">Partial diff. Open the pull request on the provider for the full change.</p>
          <PullReport :key="change.fingerprint" :repository="repository" :number="number"
            :file="{ path: file.path, fingerprint: change.fingerprint }" :previous="reports.get(change.fingerprint)"
            @generated="reports.set(change.fingerprint, $event)" />
          <FileComparison :key="change.fingerprint" :change="change" />
        </template>
      </section>
    </li>
  </ul>
</template>
