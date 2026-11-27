<script setup lang="ts">
import { ChevronRight, FileCode } from "@lucide/vue";
import type { ReviewProgress as HostProgress } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import { computed, nextTick, onBeforeUpdate, onUpdated, ref, useTemplateRef, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { createFileReviews } from "../review/file-reviews";
import { usePreferences } from "../stores/preferences";
import FileComparison from "./FileComparison.vue";
import ReportCard from "./ReportCard.vue";
import ReviewProgress from "./ReviewProgress.vue";
import RiskBreakdown from "./RiskBreakdown.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{
  files: FileSummary[];
  reviews: ReturnType<typeof createFileReviews>;
  hostFiles?: Map<string, HostProgress>;
  preparing?: boolean;
  revision?: string;
}>();
defineEmits<{ cancelPr: [] }>();
const prefs = usePreferences();
const selected = defineModel<string>("selected");
const retry = ref(0);
const change = ref<FileChange>();
const error = ref("");
const batchSize = 50;
const visibleCount = ref(batchSize);
watch(() => props.files, (files, _, onCleanup) => {
  visibleCount.value = batchSize;
  if (files.length <= batchSize) return;
  let frame = requestAnimationFrame(renderMore);
  function renderMore() {
    visibleCount.value += batchSize;
    if (visibleCount.value < files.length) frame = requestAnimationFrame(renderMore);
  }
  onCleanup(() => cancelAnimationFrame(frame));
}, { immediate: true });
const rankedFiles = computed<ReturnType<typeof props.reviews.rankFiles>>((previous) => {
  const ranked = props.reviews.rankFiles(props.files);
  const path = selected.value;
  if (!path || !previous) return ranked;
  const slot = previous.findIndex(({ file }) => file.path === path);
  const index = ranked.findIndex(({ file }) => file.path === path);
  if (slot >= 0 && index >= 0 && slot !== index)
    ranked.splice(slot, 0, ...ranked.splice(index, 1));
  return ranked;
});
const expanded = useTemplateRef<HTMLElement[]>("expanded");
let readingPosition: { pane: HTMLElement; anchor: HTMLElement; top: number } | undefined;
onBeforeUpdate(() => {
  readingPosition = undefined;
  const row = expanded.value?.[0]?.parentElement;
  const pane = row?.closest<HTMLElement>(".detail-pane");
  if (!row || !pane) return;
  const bounds = row.getBoundingClientRect();
  const viewport = pane.getBoundingClientRect();
  if (bounds.bottom <= viewport.top || bounds.top >= viewport.bottom) return;
  // Anchor the visible content, not just the row index: rows can wrap, and a
  // completed file summary can also change height above the diff being read.
  const hit = document.elementFromPoint(
    (bounds.left + bounds.right) / 2, Math.max(bounds.top, viewport.top) + 1,
  );
  const anchor = hit instanceof HTMLElement && row.contains(hit) ? hit : row;
  readingPosition = { pane, anchor, top: anchor.getBoundingClientRect().top };
});
onUpdated(() => {
  if (!readingPosition) return;
  const { pane, anchor, top } = readingPosition;
  readingPosition = undefined;
  if (anchor.isConnected && expanded.value?.[0]?.parentElement?.contains(anchor))
    pane.scrollTop += anchor.getBoundingClientRect().top - top;
});
watch(rankedFiles, async () => {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !focused.closest(".file-list")) return;
  await nextTick();
  // Moving a keyed row can blur its focused control even though it is still mounted.
  if (focused.isConnected && document.activeElement === document.body)
    focused.focus({ preventScroll: true });
});
// A later PR progress event can replace the cached report while a diff is open.
const displayedReport = computed(() => {
  const preview = change.value;
  if (preview?.kind !== "patch" || preview.path !== selected.value) return;
  const cached = props.reviews.completed.get(preview.path);
  if (cached?.path === preview.path && cached.fingerprint === preview.fingerprint)
    return cached.report;
});
const rows = computed(() => rankedFiles.value.slice(0, visibleCount.value).map(({ file, report: cached }) => {
  const report = selected.value === file.path && change.value ? displayedReport.value : cached;
  const progress = props.hostFiles?.get(file.path);
  const kind = progress?.revision === props.revision ? progress?.kind : undefined;
  const hostState = kind === "file-start" ? "running" : kind === "file-unavailable" ? "unavailable" : props.preparing && !report && !kind ? "queued" : undefined;
  return { file, report, hostState, state: props.reviews.states.get(file.path) ?? (hostState && {kind: hostState}) };
}));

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
      const previous = reviews.completed.get(path);
      if (previous && (result.kind !== "patch" || previous.fingerprint !== result.fingerprint)) {
        reviews.invalidate(path);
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
  <TransitionGroup tag="ul" name="file-rank" class="file-list">
    <li v-for="{ file, state, report, hostState } in rows" :key="file.path" :class="{ 'file-open': selected === file.path }">
      <button
        type="button"
        class="file-toggle"
        :aria-expanded="selected === file.path"
        @click="selected = selected === file.path ? undefined : file.path"
      >
        <ChevronRight class="disclosure-chevron" aria-hidden="true" />
        <ReviewProgress v-if="state?.kind === 'running' || state?.kind === 'queued'" compact :queued="state.kind === 'queued'" />
        <FileCode v-else
          class="file-icon"
          aria-hidden="true"
        />
        <span class="file-path"
          ><code>{{ file.path }}</code
          ><small v-if="file.previousPath"
            >Previously {{ file.previousPath }}</small
          ></span
        >
        <small v-if="state?.kind === 'error'" class="muted">Review failed</small>
        <small v-else-if="state?.kind === 'unavailable'" class="muted">Diff unavailable</small>
        <RiskPill v-if="report" :level="report.level" :report="report" />
        <Badge variant="secondary" :data-change="file.status">{{
          file.status
        }}</Badge>
      </button>
      <section
        v-if="selected === file.path"
        ref="expanded"
        :aria-label="`Changes to ${file.path}`"
      >
        <template v-if="error">
          <p role="alert" class="notice">{{ error }}</p>
          <Button size="sm" variant="outline" @click="retry++"
            >Retry diff</Button
          >
        </template>
        <ReviewProgress v-else-if="!change" label="Loading file diff…" class="notice mx-3" />
        <template v-else>
          <ReportCard v-if="change.kind === 'patch'" file
            :report="displayedReport"
            :error="state?.kind === 'error' ? state.message : undefined"
            :busy="state?.kind === 'queued' || state?.kind === 'running'"
            :waiting="state?.kind === 'queued'"
            :cancel-label="hostState ? 'Cancel PR review' : 'Cancel'"
            @summarise="reviews.review(file.path, change)" @cancel="hostState ? $emit('cancelPr') : reviews.cancel(file.path)" />
          <p v-if="change.kind === 'patch' && change.partial" class="notice">
            Partial diff. Open the pull request on the provider for the full
            change.
          </p>
          <Tabs default-value="diff" :unmount-on-hide="false">
            <TabsList :aria-label="`Views for ${file.path}`" class="mx-3 mt-2">
              <TabsTrigger value="diff">Diff</TabsTrigger>
              <TabsTrigger value="scores">Risk by area</TabsTrigger>
            </TabsList>
            <TabsContent value="diff">
              <FileComparison v-if="change.kind === 'patch'" :key="change.fingerprint" :change="change"
                :report="state ? undefined : displayedReport" />
              <p v-else class="notice">{{ change.reason }}</p>
            </TabsContent>
            <TabsContent value="scores" class="px-3 pb-3">
              <p v-if="change.kind === 'unavailable'" class="muted">This file cannot be scored without a text diff. {{ change.reason }}</p>
              <RiskBreakdown v-else-if="displayedReport" :scores="displayedReport.scores" />
              <p v-else-if="state?.kind === 'queued' || state?.kind === 'running'" class="muted" role="status">Scores will appear when the file review finishes.</p>
              <p v-else-if="state?.kind === 'error'" class="muted">No scores are available. Select Retry review above to try again.</p>
              <p v-else class="muted">Select Review file above to see scores and reasons for this change.</p>
            </TabsContent>
          </Tabs>
        </template>
      </section>
    </li>
  </TransitionGroup>
</template>
