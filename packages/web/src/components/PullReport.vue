<script setup lang="ts">
import type { PullReport } from "@workspace/core/contracts";
import type { FileSelection } from "@workspace/core/file-change";
import { onBeforeUnmount, ref } from "vue";
import { useApiClient } from "../api/injection";

const props = defineProps<{ repository: string; number: number; file?: FileSelection; previous?: PullReport }>();
const emit = defineEmits<{ generated: [report: PullReport] }>();
const api = useApiClient();
const report = ref<PullReport | undefined>(props.previous);
const running = ref(false);
const error = ref("");
const labels = { low: "All clear · Low risk", risky: "Take cover · Risky", unrated: "Not rated" };
let current: AbortController | undefined;

async function summarise() {
  if (running.value) return;
  const request = new AbortController();
  current = request;
  running.value = true;
  error.value = "";
  try {
    const result = await api.summarisePull(props.repository, props.number, request.signal, props.file);
    if (!request.signal.aborted) {
      report.value = result;
      emit("generated", result);
    }
  } catch (cause) {
    if (!request.signal.aborted)
      error.value = cause instanceof Error ? cause.message : "Could not generate a summary.";
  } finally {
    if (current === request) {
      running.value = false;
      current = undefined;
    }
  }
}
onBeforeUnmount(() => current?.abort());
</script>

<template>
  <section class="hodges-report" :aria-label="file ? 'Hodges file overview' : 'Hodges PR assessment'">
    <h3>Hodges says…</h3>
    <template v-if="report">
      <p class="risk-label" :data-level="report.level">{{ labels[report.level] }}</p>
      <p>{{ report.summary }}</p>
      <p><strong>Why:</strong> {{ report.rationale }}</p>
      <small>{{ file ? "Based only on the displayed file diff." : "Preliminary assessment of PR metadata, not a review of the code diff." }}</small>
    </template>
    <template v-else>
      <p v-if="file">Send this file’s entire available preview, not just the selected change block, to your configured model. This uses your model allowance.</p>
      <p v-else>Summarise the title, description, commit messages and changed file names with your configured model. This uses your model allowance; no code diff is sent.</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <button v-if="!running" type="button" @click="summarise">{{ error ? "Retry Summary" : file ? "Summarise file" : "Summarise PR" }}</button>
        <template v-else>
          <span role="status">{{ file ? "Hodges is reading this file diff…" : "Hodges is reading this PR…" }}</span>
          <button type="button" class="secondary" @click="current?.abort()">Cancel</button>
        </template>
      </div>
    </template>
  </section>
</template>
