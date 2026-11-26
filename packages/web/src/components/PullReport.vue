<script setup lang="ts">
import type { PullReport } from "@workspace/core/contracts";
import { onBeforeUnmount, ref, watch } from "vue";
import { useApiClient } from "../api/injection";
import { queueSummary } from "../api/summary-queue";
import { usePreferences } from "../stores/preferences";
import ReportCard from "./ReportCard.vue";

const props = defineProps<{
  repository: string;
  number: number;
  previous?: PullReport;
  model?: string;
}>();
const emit = defineEmits<{ generated: [report: PullReport] }>();
const api = useApiClient();
const preferences = usePreferences();
const report = ref<PullReport | undefined>(props.previous);
const running = ref(false);
const waiting = ref(false);
const error = ref("");
let current: AbortController | undefined;

function cancel(request = current) {
  request?.abort();
  if (current === request) {
    running.value = false;
    current = undefined;
  }
}

async function summarise(request = new AbortController()) {
  if (current && !current.signal.aborted) return;
  current = request;
  running.value = true;
  waiting.value = true;
  error.value = "";
  try {
    const result = await queueSummary(request.signal, () => {
      waiting.value = false;
      return api.summarisePull(props.repository, props.number, request.signal, undefined, props.model);
    });
    if (!request.signal.aborted) {
      report.value = result;
      emit("generated", result);
    }
  } catch (cause) {
    if (!request.signal.aborted)
      error.value =
        cause instanceof Error
          ? cause.message
          : "Could not generate a summary.";
  } finally {
    if (current === request) {
      running.value = false;
      current = undefined;
    }
  }
}
watch(() => preferences.autoSummarise, (enabled, _, onCleanup) => {
  if (!enabled || report.value || (current && !current.signal.aborted)) return;
  const request = new AbortController();
  onCleanup(() => cancel(request));
  void summarise(request);
}, { immediate: true });
onBeforeUnmount(() => current?.abort());
</script>

<template>
  <ReportCard :report="report" :busy="running" :waiting="waiting" :error="error" @summarise="summarise()" @cancel="cancel()" />
</template>
