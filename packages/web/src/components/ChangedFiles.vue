<script setup lang="ts">
import { ChevronRight, FileCode } from "@lucide/vue";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import { computed, ref, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { createFileReviews } from "../review/file-reviews";
import { usePreferences } from "../stores/preferences";
import FileComparison from "./FileComparison.vue";
import ReportCard from "./ReportCard.vue";
import ReviewProgress from "./ReviewProgress.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{
  files: FileSummary[];
  reviews: ReturnType<typeof createFileReviews>;
}>();
const prefs = usePreferences();
const selected = defineModel<string>("selected");
const retry = ref(0);
const change = ref<FileChange>();
const error = ref("");
const rows = computed(() => props.files.map(file => ({ file, state: props.reviews.states.get(file.path) })));
const active = computed(() => selected.value ? props.reviews.states.get(selected.value) : undefined);

watch([selected, retry, () => props.reviews], async ([path, , reviews], _, onCleanup) => {
  change.value = undefined;
  error.value = "";
  if (path === undefined) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const result = await reviews.preview(path);
    if (!controller.signal.aborted) {
      change.value = result;
      const state = reviews.states.get(path);
      if (state?.kind === "done" && (result.kind !== "patch" || state.fingerprint !== result.fingerprint)) {
        reviews.cancel(path);
        if (prefs.autoSummarise) void reviews.review(path);
      }
    }
  } catch (cause) {
    if (!controller.signal.aborted)
      error.value =
        cause instanceof Error
          ? cause.message
          : "Could not load the file diff.";
  }
}, { immediate: true });
</script>

<template>
  <ul class="file-list">
    <li v-for="{ file, state } in rows" :key="file.path">
      <button
        type="button"
        class="file-toggle"
        :aria-expanded="selected === file.path"
        @click="selected = selected === file.path ? undefined : file.path"
      >
        <ChevronRight class="disclosure-chevron" aria-hidden="true" /><FileCode
          class="file-icon"
          aria-hidden="true"
        />
        <span class="file-path"
          ><code>{{ file.path }}</code
          ><small v-if="file.previousPath"
            >Previously {{ file.previousPath }}</small
          ></span
        >
        <RiskPill v-if="state?.kind === 'done'" :level="state.report.level" />
        <small v-else-if="state?.kind === 'error'" class="muted">Review failed</small>
        <small v-else-if="state?.kind === 'unavailable'" class="muted">No text diff</small>
        <ReviewProgress v-else-if="state?.kind === 'running' || state?.kind === 'queued'" :queued="state.kind === 'queued'" />
        <Badge variant="secondary" :data-change="file.status">{{
          file.status
        }}</Badge>
      </button>
      <section
        v-if="selected === file.path"
        :aria-label="`Changes to ${file.path}`"
      >
        <template v-if="error">
          <p role="alert" class="notice">{{ error }}</p>
          <Button size="sm" variant="outline" @click="retry++"
            >Retry diff</Button
          >
        </template>
        <p v-else-if="!change" role="status" class="notice">
          Loading file diff…
        </p>
        <p v-else-if="change.kind === 'unavailable'" class="notice">
          {{ change.reason }}
        </p>
        <template v-else>
          <ReportCard file
            :report="active?.kind === 'done' ? active.report : undefined"
            :error="active?.kind === 'error' ? active.message : undefined"
            :busy="active?.kind === 'queued' || active?.kind === 'running'"
            :waiting="active?.kind === 'queued'"
            @summarise="reviews.review(file.path)" @cancel="reviews.cancel(file.path)" />
          <p v-if="change.partial" class="notice">
            Partial diff. Open the pull request on the provider for the full
            change.
          </p>
          <FileComparison
            :key="change.fingerprint"
            :change="change"
          />
        </template>
      </section>
    </li>
  </ul>
</template>
