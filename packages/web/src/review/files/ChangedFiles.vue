<script setup lang="ts">
import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, MessageSquare, MessagesSquare } from "@lucide/vue";
import { useIntersectionObserver } from "@vueuse/core";
import type { ReviewProgress as HostProgress, LineChatSelection } from "@workspace/core/contracts";
import { sourceBlocks } from "@workspace/core/diff-lines";
import type { FileChange } from "@workspace/core/file-change";
import type { FileSummary } from "@workspace/core/pull-details";
import { outdatedReviewHead, StaleFileDiffError } from "@workspace/core/repositories";
import { excludedFileCategory } from "@workspace/core/risk";
import type { FileRiskFilter } from "@workspace/core/workspace-preferences";
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useApiClient } from "../../api/injection";
import { webActivity } from "../../app/interface-errors";
import { useUiZoom } from "../../app/ui-zoom";
import CopyButton from "../../content/CopyButton.vue";
import FileComparison from "../../diff/FileComparison.vue";
import { useProviderComments } from "../../diff/provider-comments";
import UserComments from "../../diff/UserComments.vue";
import { useWorkspaceProfile } from "../../preferences/workspace-profile";
import CommitPill from "../../repository/CommitPill.vue";
import { useRequestTerms } from "../../repository/provider-presentation";
import SourceSteps from "../overview/SourceSteps.vue";
import { useOverviewSources } from "../overview/source-navigation";
import ReportCard from "../reports/ReportCard.vue";
import ReviewActionButton from "../reports/ReviewActionButton.vue";
import ReviewProgress from "../reports/ReviewProgress.vue";
import RiskPill from "../reports/RiskPill.vue";
import type { ChangedFileReviews } from "./changed-file-view";
import FileGroupHeading from "./FileGroupHeading.vue";
import FileTypeIcon from "./FileTypeIcon";
import { adjacentFileReviews, fileListWindow, type RankedGroup } from "./file-list";

const props = defineProps<{
  pullUrl?: string;
  repository: string;
  files: FileSummary[];
  rankedGroups: RankedGroup[];
  riskFilter: FileRiskFilter;
  reviews: ChangedFileReviews;
  hostFiles?: Map<string, HostProgress>;
  preparing?: boolean;
  reviewDisabled?: boolean;
  revision?: string;
  headCommit?: string;
  commentCount?: number;
  commentRefresh?: number;
}>();
const emit = defineEmits<{ cancelWhole: []; refresh: [path: string]; chat: [id: string]; explain: [selection: LineChatSelection] }>();
const zoom = useUiZoom();
const sources = useOverviewSources();
const terms = useRequestTerms();
const selected = defineModel<string>("selected");
const profile = useWorkspaceProfile();
const { byFile, error: commentError, reload: reloadComments } = useProviderComments(
  useApiClient(),
  () => profile.ready && profile.settings.showInlineComments ? props.pullUrl : undefined,
  () => props.revision,
  () => props.commentCount,
  () => props.files,
  () => props.commentRefresh,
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
const loadedChange = ref<FileChange>();
const change = computed(() => {
  if ("previews" in props.reviews) return selected.value === undefined ? undefined : props.reviews.previews.get(selected.value);
  return loadedChange.value;
});
const fileComments = computed(() => selected.value ? byFile.value.get(selected.value) ?? [] : []);
const openCommentFiles = computed(() => {
  const paths = new Set<string>();
  for (const [path, comments] of byFile.value)
    if (comments.some(comment => comment.status === "open")) paths.add(path);
  return paths;
});
const lineComments = computed(() => fileComments.value.filter(c => c.side !== undefined));
const error = ref<Error>();
const matchingDiff = computed(() => change.value?.kind === "patch" && change.value.revision === props.revision);
const step = computed(() => sources?.current.value);
const sourceLocation = computed(() => {
  const preview = change.value;
  if (step.value?.hunk && preview?.kind === "patch" && preview.path === step.value.path && matchingDiff.value)
    return sourceBlocks(preview.patch).locate(step.value.hunk, step.value.line);
});
const sourceLayout = ref(0);
const unplaced = computed(() => error.value || (change.value && !matchingDiff.value) ? fileComments.value : fileComments.value.filter(c => !c.side));
const batchSize = 50;
const visibleCount = ref(batchSize);
watch([() => props.pullUrl, () => props.riskFilter], () => { visibleCount.value = batchSize; });
const fileWindow = computed(() => fileListWindow(props.rankedGroups, collapsedGroups.value, visibleCount.value, selected.value));
const moreFiles = useTemplateRef<HTMLElement>("moreFiles");
function revealMore() {
  visibleCount.value = Math.min(fileWindow.value.total, fileWindow.value.shown + batchSize);
}
useIntersectionObserver(moreFiles, ([entry]) => {
  if (entry?.isIntersecting && !moreFiles.value?.contains(document.activeElement)) revealMore();
}, { root: computed(() => moreFiles.value?.closest<HTMLElement>(".detail-pane")), rootMargin: "200px 0px" });
async function showMoreFiles() {
  const finish = webActivity("showMoreFiles");
  const first = fileWindow.value.shown;
  revealMore();
  await nextTick();
  fileGroups.value?.querySelectorAll<HTMLButtonElement>(".file-disclosure")[first]?.focus();
  finish("completed");
}
const fileGroups = useTemplateRef<HTMLElement>("fileGroups");
watch(() => props.rankedGroups, async () => {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !focused.closest(".file-list")) return;
  await nextTick();
  // Moving a keyed row can blur its focused control even though it is still mounted.
  if (focused.isConnected && document.activeElement === document.body)
    focused.focus({ preventScroll: true });
});
// A later progress event can replace the cached report while a diff is open.
const displayedReport = computed(() => {
  const preview = change.value;
  if (preview?.kind !== "patch" || preview.path !== selected.value) return;
  const cached = props.reviews.visibleFile(preview.path);
  if (cached?.path === preview.path && cached.fingerprint === preview.fingerprint)
    return cached.report;
});
const visibleGroups = computed(() => {
  return fileWindow.value.groups.map(group => {
    const rows = group.rows.map(({ file, report: cached, retainedAfterFailure }) => {
      const excluded = excludedFileCategory(file.path);
      if (excluded) return { file, excluded };
      const report = cached;
      const progress = props.hostFiles?.get(file.path);
      const host = progress?.revision === props.revision ? progress : undefined;
      const deferred = "previews" in props.reviews && props.reviews.previews.get(file.path)?.kind === "deferred";
      const local = props.reviews.stateFor(file.path);
      const wholeFile = host?.kind === "file-start" && local?.kind !== "running" && local?.kind !== "queued";
      const state = wholeFile ? { kind: "running" as const, chunk: host.chunk }
        : local ?? (host?.kind === "file-unavailable" && !deferred ? { kind: "unavailable" as const, reason: host.reason } : undefined);
      const progressLabel = state?.kind === "running" ? "Reviewing…"
        : state?.kind === "queued" ? "Waiting to start file review…" : undefined;
      const actionInRow = selected.value !== file.path || (!!progressLabel && !report) || (props.reviewDisabled && !progressLabel);
      const canReview = !props.preparing && state?.kind !== "stale" && state?.kind !== "unavailable";
      return { file, excluded, report, retainedAfterFailure, outdatedHead: outdatedReviewHead(report?.reviewedHead, props.headCommit), discussionId: props.reviews.discussionId?.(file.path), wholeFile, canReview, state, progressLabel, actionInRow };
    });
    return { ...group, rows };
  });
});

function cancelReview(path: string, wholeFile?: boolean) {
  if (wholeFile) emit("cancelWhole");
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
watch([selected, alignment, () => step.value?.position, sourceLocation, sourceLayout], ([path, target, , location], _, onCleanup) => {
  if (target && path !== target.path) {
    alignment.value = undefined;
    return;
  }
  if (!path || typeof window === "undefined") return;
  // History can select a row before its group is expanded or its batch is rendered.
  for (const { label, ranked } of props.rankedGroups) {
    if (ranked.some(({ file }) => file.path === path)) {
      if (collapsedGroups.value.includes(label)) collapsedGroups.value = collapsedGroups.value.filter(group => group !== label);
      visibleCount.value = Math.max(visibleCount.value, fileWindow.value.shown);
      break;
    }
  }
  // Measure after the expanded row and any newly docked chat have laid out.
  const frame = requestAnimationFrame(() => {
    const row = expanded.value?.[0]?.parentElement;
    const pane = row?.closest<HTMLElement>(".detail-pane");
    const panel = row?.closest<HTMLElement>('[role="tabpanel"]');
    if (!row || !pane || !panel) return;
    const top = row.getBoundingClientRect().top;
    const bounds = pane.getBoundingClientRect();
    const fromSource = sources?.takeSourceFocus(path);
    const steps = row.querySelector<HTMLElement>(".source-steps");
    const block = location && row.querySelector<HTMLElement>("[data-source-offset], .source-block");
    if (!block && !target && !fromSource && top >= bounds.top && top < bounds.bottom) return;
    // A short or still-loading last diff otherwise clamps scrollTop before its header.
    const destination = block && steps
      ? block.getBoundingClientRect().top - steps.getBoundingClientRect().height + (Number(block.dataset.sourceOffset ?? 0) - parseFloat(getComputedStyle(pane).paddingTop)) * zoom.factor
      : top;
    const offset = destination - panel.getBoundingClientRect().top;
    panel.style.minHeight = `${offset / zoom.factor + pane.clientHeight}px`;
    onCleanup(() => panel.style.removeProperty("min-height"));
    if (fromSource || target?.direction) {
      const control = target?.direction && row.querySelector<HTMLButtonElement>(`[data-file-nav="${target.direction}"]:enabled`);
      (steps ?? control ?? row.querySelector<HTMLButtonElement>(".file-disclosure"))?.focus({ preventScroll: true });
    }
    pane.scrollTop += (destination - bounds.top) / zoom.factor;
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
  loadedChange.value = undefined;
  error.value = undefined;
  if (path === undefined || "previews" in reviews) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const result = await reviews.preview(path);
    if (!controller.signal.aborted) {
      loadedChange.value = result;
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
  <div ref="fileGroups" class="file-groups">
    <div v-if="files.length" class="file-list-toolbar col-span-full flex flex-wrap-reverse items-center gap-x-2">
      <FileGroupHeading v-if="visibleGroups[0]" :group="visibleGroups[0]" class="mt-auto grow" @toggle="toggleGroup(visibleGroups[0])" />
      <slot name="filter" />
    </div>
    <template v-for="(group, index) in visibleGroups" :key="group.label">
      <FileGroupHeading v-if="index > 0" :group="group" class="col-span-full mt-4" @toggle="toggleGroup(group)" />
      <TransitionGroup v-if="!group.collapsed" tag="ul" name="file-rank" class="change-list file-list" :aria-label="group.label">
        <li v-for="{ file, excluded, state, report, retainedAfterFailure, outdatedHead, wholeFile, canReview, discussionId, progressLabel, actionInRow } in group.rows" :key="file.path" :class="{ 'file-open': selected === file.path }">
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
              </div>
              <div v-if="file.lastCommit || byFile.has(file.path)" class="inline-flex items-center gap-1.5">
                <CommitPill v-if="file.lastCommit" :repository="repository" :commit="file.lastCommit" :title="`Last changed in commit ${file.lastCommit}`" :aria-label="`View commit ${file.lastCommit} that last changed ${file.path}`" />
                <span v-if="byFile.has(file.path)" class="inline-flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground" :title="`User comments on ${file.path}${openCommentFiles.has(file.path) ? ' (includes open comments)' : ''}`">
                  <MessageSquare aria-hidden="true" class="size-4" :class="{ 'text-amber-800 dark:text-amber-300': openCommentFiles.has(file.path) }" />
                  {{ byFile.get(file.path)?.length }}<span class="sr-only">{{ byFile.get(file.path)?.length === 1 ? 'user comment' : 'user comments' }}{{ openCommentFiles.has(file.path) ? ', includes open comments' : '' }}</span>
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
              <Badge v-if="outdatedHead" variant="outline" class="border-red-300 text-red-900 dark:border-red-800 dark:text-red-200" :title="`File reviewed at ${outdatedHead.slice(0, 7)}; the ${pullUrl ? terms.short : 'branch'} head has changed.`">Out of date</Badge>
              <small v-if="retainedAfterFailure" class="muted">Showing the last successful file review.</small>
              <Button v-if="selected === file.path && sources?.active.value && !step" type="button" size="xs"
                class="file-back relative ms-auto me-2" @click="sources.back">
                <ArrowLeft aria-hidden="true" />Back to overview
              </Button>
            </div>
            <ReviewProgress v-if="selected !== file.path && progressLabel" class="file-row-progress min-w-0 justify-self-end" :label="progressLabel" :queued="state?.kind === 'queued'" />
            <ReviewActionButton v-if="actionInRow && (progressLabel || canReview)" class="file-row-action relative col-start-3 justify-self-start" :busy="!!progressLabel"
              :disabled="reviewDisabled && !progressLabel"
              :subject="wholeFile ? `whole ${pullUrl ? terms.noun : 'branch'} (reviewing ${file.path})` : file.path"
              @click="progressLabel ? cancelReview(file.path, wholeFile) : reviews.review(file.path)" />
            <RiskPill v-if="report" class="col-start-4 justify-self-end" :level="report.level" :qualifier="outdatedHead || retainedAfterFailure ? 'Previous review' : undefined" />
          </div>
          <section
            v-if="selected === file.path"
            ref="expanded"
            :aria-label="`Changes to ${file.path}`"
          >
            <SourceSteps v-if="step" :missing-block="!!step.hunk && !!change && !sourceLocation" />
            <ReportCard v-if="!excluded && (progressLabel || report || change?.kind === 'patch' || change?.kind === 'deferred')" :file-path="file.path"
              :report="report" :branch="!pullUrl" :outdated-head="outdatedHead" :historical="!!report?.chatId && reviews.currentChatId?.(file.path) !== report.chatId" :can-review="(change?.kind === 'patch' || change?.kind === 'deferred') && canReview"
              :error="state?.kind === 'error' ? state.message : undefined"
              :busy="!!progressLabel" :progress-label="progressLabel" :action-in-row="actionInRow"
              :waiting="state?.kind === 'queued'"
              :review-subject="wholeFile ? `whole ${pullUrl ? terms.noun : 'branch'}` : file.path"
              @chat="id => openFileChat(file.path, id)"
              @summarise="reviews.review(file.path, loadedChange)" @cancel="cancelReview(file.path, wholeFile)">
              <template #navigation>
                <nav v-if="!step && (neighbours?.previous || neighbours?.next)" aria-label="File review navigation"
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
              <summary>{{ change?.kind === 'deferred' ? 'Notes from the reviewed diff' : 'Notes from the previous diff' }}</summary>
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
                Only part of the diff is displayed here. <template v-if="pullUrl"><a :href="pullUrl" target="_blank" rel="noopener noreferrer" class="text-primary underline underline-offset-2">Open the {{ terms.short }}</a> for the provider’s view.</template>
              </p>
              <FileComparison v-if="change.kind === 'patch'" :key="`${pullUrl}:${change.fingerprint}`" :change="change" :pull-url="pullUrl" :comments="matchingDiff ? lineComments : []"
                :source-location="sourceLocation" :report="displayedReport" :revision="change.revision" @source-ready="sourceLayout++" @explain="emit('explain', $event)" />
              <div v-else class="px-3 py-2"><p class="notice">{{ change.reason }} <a v-if="pullUrl" :href="pullUrl" target="_blank" rel="noopener noreferrer">Open the {{ terms.short }}</a></p></div>
            </template>
            <details v-if="unplaced.length" class="px-3 py-2 text-sm">
              <summary>Other user comments on this file ({{ unplaced.length }})</summary>
              <UserComments :comments="unplaced" />
            </details>
          </section>
        </li>
      </TransitionGroup>
    </template>
    <div v-if="fileWindow.shown < fileWindow.total" ref="moreFiles" class="col-span-full flex items-center gap-2">
      <Button type="button" size="xs" variant="quiet" @click="showMoreFiles">Show more files</Button>
      <small class="muted">{{ fileWindow.shown }} of {{ fileWindow.total }} shown</small>
    </div>
    <p v-if="commentError" role="status" class="notice col-span-full">File comments unavailable: {{ commentError }}
      <Button type="button" size="xs" variant="quiet" @click="reloadComments">Retry loading comments</Button>
      <a class="text-primary underline" :href="pullUrl" target="_blank" rel="noopener noreferrer">Open {{ terms.short }}</a>
    </p>
  </div>
</template>
