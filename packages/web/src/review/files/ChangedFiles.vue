<script setup lang="ts">
import { ArrowDown, ArrowUp, ChevronRight, MessageSquare, MessagesSquare } from "@lucide/vue";
import type { ReviewProgress as HostProgress, LineChatSelection } from "@workspace/core/contracts";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import { outdatedReviewHead, StaleFileDiffError } from "@workspace/core/repositories";
import { excludedFileCategory } from "@workspace/core/risk";
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useApiClient } from "../../api/injection";
import { useUiZoom } from "../../app/ui-zoom";
import CopyButton from "../../content/CopyButton.vue";
import FileComparison from "../../diff/FileComparison.vue";
import { commentsByFile, useProviderComments } from "../../diff/provider-comments";
import UserComments from "../../diff/UserComments.vue";
import { useWorkspaceProfile } from "../../preferences/workspace-profile";
import { useRequestTerms } from "../../repository/provider-presentation";
import ReportCard from "../reports/ReportCard.vue";
import ReviewActionButton from "../reports/ReviewActionButton.vue";
import ReviewProgress from "../reports/ReviewProgress.vue";
import RiskPill from "../reports/RiskPill.vue";
import FileTypeIcon from "./FileTypeIcon";
import { adjacentFileReviews, type RankedGroup } from "./file-list";
import type { createFileReviews } from "./file-reviews";

const props = defineProps<{
  pullUrl: string;
  files: FileSummary[];
  rankedGroups: RankedGroup[];
  reviews: ReturnType<typeof createFileReviews>;
  hostFiles?: Map<string, HostProgress>;
  preparing?: boolean;
  revision?: string;
  headCommit?: string;
  commentCount?: number;
}>();
const emit = defineEmits<{ cancelPr: []; refresh: [path: string]; chat: [id: string]; explain: [selection: LineChatSelection] }>();
const zoom = useUiZoom();
const terms = useRequestTerms();
const selected = defineModel<string>("selected");
const profile = useWorkspaceProfile();
const { comments, error: commentError, loading: loadingComments, reload: reloadComments } = useProviderComments(
  useApiClient(),
  () => profile.ready && profile.settings.showInlineComments ? props.pullUrl : undefined,
  () => props.revision,
  () => props.commentCount,
);
const collapsedGroups = defineModel<string[]>("collapsedGroups", { required: true });
function toggleGroup(group: RankedGroup) {
  if (collapsedGroups.value.includes(group.label)) {
    collapsedGroups.value = collapsedGroups.value.filter(label => label !== group.label);
  } else {
    if (group.ranked.some(({ file }) => file.path === selected.value)) selected.value = undefined;
    collapsedGroups.value = [...collapsedGroups.value, group.label];
  }
}
const retry = ref(0);
const change = ref<FileChange>();
const byFile = computed(() => commentsByFile(props.files, comments.value));
const fileComments = computed(() => selected.value ? byFile.value.get(selected.value) ?? [] : []);
const lineComments = computed(() => fileComments.value.filter(c => c.side !== undefined));
const error = ref<Error>();
const matchingDiff = computed(() => change.value?.kind === "patch" && change.value.revision === props.revision);
const unplaced = computed(() => error.value || (change.value && !matchingDiff.value) ? fileComments.value : fileComments.value.filter(c => !c.side));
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
watch(() => props.rankedGroups, async () => {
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
  const cached = props.reviews.visibleFile(preview.path);
  if (cached?.path === preview.path && cached.fingerprint === preview.fingerprint)
    return cached.report;
});
const visibleGroups = computed(() => {
  let remaining = visibleCount.value;
  return props.rankedGroups.map(group => {
    const collapsed = collapsedGroups.value.includes(group.label);
    const rows = (collapsed ? [] : group.ranked.slice(0, remaining)).map(({ file, report: cached }) => {
      const excluded = excludedFileCategory(file.path);
      if (excluded) return { file, excluded };
      const report = cached;
      const progress = props.hostFiles?.get(file.path);
      const host = progress?.revision === props.revision ? progress : undefined;
      const local = props.reviews.states.get(file.path);
      const reviewingPrFile = host?.kind === "file-start" && local?.kind !== "running" && local?.kind !== "queued";
      const state = reviewingPrFile ? { kind: "running" as const, chunk: host.chunk }
        : local ?? (host?.kind === "file-unavailable" ? { kind: "unavailable" as const, reason: host.reason } : undefined);
      const progressLabel = state?.kind === "running" ? "Reviewing…"
        : state?.kind === "queued" ? "Waiting to start file review…" : undefined;
      const actionInRow = selected.value !== file.path || (!!progressLabel && !report);
      const canReview = !props.preparing && state?.kind !== "stale" && state?.kind !== "unavailable";
      return { file, excluded, report, outdatedHead: outdatedReviewHead(report?.reviewedHead, props.headCommit), discussionId: props.reviews.discussionId(file.path), reviewingPrFile, canReview, state, progressLabel, actionInRow };
    });
    remaining -= rows.length;
    return { ...group, collapsed, rows };
  });
});

function cancelReview(path: string, reviewingPrFile?: boolean) {
  if (reviewingPrFile) emit("cancelPr");
  else props.reviews.cancel(path);
}

const expanded = useTemplateRef<HTMLElement[]>("expanded");
const neighbours = computed(() => selected.value === undefined ? undefined :
  adjacentFileReviews(props.rankedGroups.flatMap(group => collapsedGroups.value.includes(group.label) ? [] : group.ranked), selected.value));
const alignment = ref<{ path: string; direction?: "previous" | "next" }>();
function showReview(path: string, direction?: "previous" | "next") {
  selected.value = path;
  alignment.value = { path, direction };
}
function navigateReview(direction: "previous" | "next") {
  const target = neighbours.value?.[direction];
  if (!target) return;
  visibleCount.value = Math.max(visibleCount.value, target.index + 1);
  showReview(target.path, direction);
}
function openFileChat(path: string, id: string) {
  showReview(path);
  emit("chat", id);
}
watch([selected, alignment], ([path, target], _, onCleanup) => {
  if (target && path !== target.path) {
    alignment.value = undefined;
    return;
  }
  if (!path) return;
  // History can select a row before its group is expanded or its batch is rendered.
  let preceding = 0;
  for (const { label, ranked } of props.rankedGroups) {
    const index = ranked.findIndex(({ file }) => file.path === path);
    const collapsed = collapsedGroups.value.includes(label);
    if (index >= 0) {
      if (collapsed) collapsedGroups.value = collapsedGroups.value.filter(group => group !== label);
      visibleCount.value = Math.max(visibleCount.value, preceding + index + 1);
      break;
    }
    if (!collapsed) preceding += ranked.length;
  }
  // Measure after the expanded row and any newly docked chat have laid out.
  const frame = requestAnimationFrame(() => {
    const row = expanded.value?.[0]?.parentElement;
    const pane = row?.closest<HTMLElement>(".detail-pane");
    const panel = row?.closest<HTMLElement>('[role="tabpanel"]');
    if (!row || !pane || !panel) return;
    const top = row.getBoundingClientRect().top;
    const bounds = pane.getBoundingClientRect();
    if (!target && top >= bounds.top && top < bounds.bottom) return;
    // A short or still-loading last diff otherwise clamps scrollTop before its header.
    const offset = row.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.style.minHeight = `${offset / zoom.factor + pane.clientHeight}px`;
    onCleanup(() => panel.style.removeProperty("min-height"));
    if (target?.direction) {
      const focus = row.querySelector<HTMLButtonElement>(`[data-file-nav="${target.direction}"]:enabled`)
        ?? row.querySelector<HTMLButtonElement>(".file-disclosure");
      focus?.focus({ preventScroll: true });
    }
    pane.scrollTop += (row.getBoundingClientRect().top - pane.getBoundingClientRect().top) / zoom.factor;
  });
  onCleanup(() => cancelAnimationFrame(frame));
}, { immediate: true, flush: "post" });
watch(visibleGroups, async () => {
  const row = expanded.value?.[0]?.parentElement;
  const pane = row?.closest<HTMLElement>(".detail-pane");
  if (!row || !pane) return;
  const bounds = row.getBoundingClientRect();
  const viewport = pane.getBoundingClientRect();
  if (bounds.bottom <= viewport.top || bounds.top >= viewport.bottom) return;
  // Rows can wrap, and a completed review can add text above the diff.
  const hit = document.elementFromPoint(
    (bounds.left + bounds.right) / 2, Math.max(bounds.top, viewport.top) + 1,
  );
  const anchor = hit instanceof HTMLElement && row.contains(hit) ? hit : row;
  const top = anchor.getBoundingClientRect().top;
  const rowTop = bounds.top;
  await nextTick();
  if (expanded.value?.[0]?.parentElement !== row) return;
  pane.scrollTop += (anchor.isConnected
    ? anchor.getBoundingClientRect().top - top
    : row.getBoundingClientRect().top - rowTop) / zoom.factor;
});

watch([selected, retry, () => props.reviews], async ([path, , reviews], _, onCleanup) => {
  change.value = undefined;
  error.value = undefined;
  if (path === undefined) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const result = await reviews.preview(path);
    if (!controller.signal.aborted) {
      change.value = result;
      reviews.displayed(result);
    }
  } catch (cause) {
    if (!controller.signal.aborted)
      error.value =
        cause instanceof Error
          ? cause
          : new Error("Could not load the file diff.");
  }
}, { immediate: true });
</script>

<template>
  <div class="file-groups">
    <p v-if="commentError" role="status" class="notice col-span-full">File comments unavailable: {{ commentError }}
      <Button type="button" size="xs" variant="quiet" @click="reloadComments">Retry loading comments</Button>
      <a class="text-primary underline" :href="pullUrl" target="_blank" rel="noopener noreferrer">Open {{ terms.short }}</a>
    </p>
    <p v-else-if="loadingComments" role="status" class="muted col-span-full text-xs">Loading file comments…</p>
    <template v-for="group in visibleGroups" :key="group.label">
      <h3 class="col-span-full not-first:mt-4">
        <button type="button" class="flex w-full items-center gap-2 text-left" :aria-expanded="!group.collapsed" @click="toggleGroup(group)">
          <ChevronRight class="size-4" :class="{ 'rotate-90': !group.collapsed }" aria-hidden="true" />
          {{ group.label }}
          <Badge variant="secondary">{{ group.ranked.length }}<span class="sr-only"> {{ group.ranked.length === 1 ? "file" : "files" }}</span></Badge>
        </button>
      </h3>
      <TransitionGroup v-if="!group.collapsed" tag="ul" name="file-rank" class="change-list file-list" :aria-label="group.label">
        <li v-for="{ file, excluded, state, report, outdatedHead, reviewingPrFile, canReview, discussionId, progressLabel, actionInRow } in group.rows" :key="file.path" :class="{ 'file-open': selected === file.path }">
          <div class="file-header change-toggle" :class="{ 'is-open': selected === file.path, 'file-header-cancel-last': progressLabel && !report }">
            <div class="file-row-details flex min-w-0 flex-wrap items-center gap-1.5">
              <div class="flex min-w-0 max-w-full items-center gap-1.5">
                <button
                  type="button"
                  class="file-disclosure"
                  :aria-expanded="selected === file.path"
                  @click="selected = selected === file.path ? undefined : file.path"
                >
                  <ChevronRight class="disclosure-chevron" aria-hidden="true" />
                  <FileTypeIcon :path="file.path" />
                  <span class="file-path">
                    <code>{{ file.path }}</code>
                    <small v-if="file.previousPath">Previously {{ file.previousPath }}</small>
                  </span>
                </button>
                <CopyButton class="relative" :text="file.path" :label="`Copy file path: ${file.path}`" />
                <Badge as="span" variant="outline" class="border-input px-1.5 py-0 text-[0.6875rem] font-normal text-muted-foreground"><span class="sr-only">Change type: </span>{{ file.status }}</Badge>
                <span v-if="byFile.has(file.path)" class="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground" :title="`User comments on ${file.path}`">
                  <MessageSquare aria-hidden="true" class="size-4" />{{ byFile.get(file.path)?.length }}<span class="sr-only">{{ byFile.get(file.path)?.length === 1 ? 'user comment' : 'user comments' }}</span>
                </span>
              </div>
              <small v-if="state?.kind === 'running' && state.chunk" class="muted" role="status">{{ state.chunk.completed === state.chunk.total ? "Combining file review…" : `Blocks reviewed: ${state.chunk.completed} of ${state.chunk.total}` }}</small>
              <Button v-if="discussionId" type="button" class="relative" variant="ghost" size="icon-xs"
                aria-controls="review-chat-panel" :aria-label="`Open review and conversation for ${file.path}`" title="Open review and conversation"
                @click="openFileChat(file.path, discussionId)"><MessagesSquare aria-hidden="true" /></Button>
              <Badge v-if="excluded" variant="secondary">Not reviewed: {{ excluded.toUpperCase() }} files are excluded</Badge>
              <Badge v-else-if="state?.kind === 'error'" variant="secondary" class="whitespace-normal">Review failed: {{ state.message }}</Badge>
              <small v-else-if="state?.kind === 'stale'" class="muted">Diff changed</small>
              <Badge v-else-if="state?.kind === 'unavailable'" variant="secondary" class="whitespace-normal">Not reviewed: {{ state.reason ?? "No text diff available." }}</Badge>
              <Badge v-if="outdatedHead" variant="outline" class="border-red-300 text-red-900 dark:border-red-800 dark:text-red-200" :title="`File reviewed at ${outdatedHead.slice(0, 7)}; the ${terms.short} head has changed.`">Out of date</Badge>
            </div>
            <ReviewProgress v-if="selected !== file.path && progressLabel" class="file-row-progress min-w-0 justify-self-end" :label="progressLabel" :queued="state?.kind === 'queued'" />
            <ReviewActionButton v-if="actionInRow && (progressLabel || canReview)" class="file-row-action relative col-start-3 justify-self-start" :busy="!!progressLabel"
              :subject="reviewingPrFile ? `whole ${terms.noun} (reviewing ${file.path})` : file.path"
              @click="progressLabel ? cancelReview(file.path, reviewingPrFile) : reviews.review(file.path)" />
            <RiskPill v-if="report" class="col-start-4 justify-self-end" :level="report.level" :qualifier="outdatedHead ? 'Previous review' : undefined" />
          </div>
          <section
            v-if="selected === file.path"
            ref="expanded"
            :aria-label="`Changes to ${file.path}`"
          >
            <UserComments :comments="unplaced" />
            <ReportCard v-if="!excluded && (progressLabel || report || change?.kind === 'patch')" file
              :report="report" :outdated-head="outdatedHead" :can-review="change?.kind === 'patch' && canReview"
              :error="state?.kind === 'error' ? state.message : undefined"
              :busy="!!progressLabel" :progress-label="progressLabel" :action-in-row="actionInRow"
              :waiting="state?.kind === 'queued'"
              :review-subject="reviewingPrFile ? `whole ${terms.noun}` : file.path"
              @chat="id => openFileChat(file.path, id)"
              @summarise="reviews.review(file.path, change)" @cancel="cancelReview(file.path, reviewingPrFile)">
              <template #navigation>
                <nav v-if="neighbours?.previous || neighbours?.next" aria-label="File review navigation"
                  class="inline-flex items-center gap-1">
                  <Button type="button" size="icon-xs" variant="quiet" data-file-nav="previous" aria-label="Previous file review"
                    :title="neighbours.previous ? `Previous file review: ${neighbours.previous.path}` : 'No previous file review'"
                    :disabled="!neighbours.previous" @click="navigateReview('previous')"><ArrowUp aria-hidden="true" /></Button>
                  <Button type="button" size="icon-xs" variant="quiet" data-file-nav="next" aria-label="Next file review"
                    :title="neighbours.next ? `Next file review: ${neighbours.next.path}` : 'No next file review'"
                    :disabled="!neighbours.next" @click="navigateReview('next')"><ArrowDown aria-hidden="true" /></Button>
                </nav>
              </template>
            </ReportCard>
            <details v-if="report?.findings.length && (change || error) && !displayedReport" class="px-3 pb-3">
              <summary>Notes from the previous diff</summary>
              <ul><li v-for="finding in report.findings" :key="`${finding.side}:${finding.startLine}:${finding.comment}`">{{ finding.comment }}</li></ul>
            </details>
            <template v-if="state?.kind === 'stale' || error instanceof StaleFileDiffError">
              <p role="alert" class="notice">{{ state?.kind === 'stale' ? state.message : error?.message }}</p>
              <Button size="sm" variant="outline" @click="emit('refresh', file.path)">Refresh {{ terms.short }} details</Button>
            </template>
            <template v-else-if="error">
              <p role="alert" class="notice">{{ error.message }}</p>
              <Button size="sm" variant="outline" @click="retry++"
                >Retry loading diff</Button
              >
            </template>
            <ReviewProgress v-else-if="!change" label="Loading diff…" class="notice mx-3" />
            <template v-else>
              <p v-if="change.kind === 'patch' && change.partial" class="notice mx-3">
                Only part of the diff is displayed here. <a :href="pullUrl" target="_blank" rel="noopener noreferrer" class="text-primary underline underline-offset-2">Open the {{ terms.short }}</a> for the provider’s view.
              </p>
              <FileComparison v-if="change.kind === 'patch'" :key="`${pullUrl}:${change.fingerprint}`" :change="change" :pull-url="pullUrl" :comments="matchingDiff ? lineComments : []"
                :report="displayedReport" :revision="change.revision" @explain="emit('explain', $event)" />
              <div v-else class="px-3 py-2"><p class="notice">{{ change.reason }} <a :href="pullUrl" target="_blank" rel="noopener noreferrer">Open the {{ terms.short }}</a></p></div>
            </template>
          </section>
        </li>
      </TransitionGroup>
    </template>
  </div>
</template>
