<script setup lang="ts">
import { MessageSquare } from "@lucide/vue";
import { useEventListener } from "@vueuse/core";
import type { FileReport, InlineComment, LineChatSelection } from "@workspace/core/contracts";
import { type SourceLocation, sourceDiffLines } from "@workspace/core/diff-lines";
import { azureFileSelectionUrl, type DiffLineRange, parsePullRequestUrl, preparePullDiffLink } from "@workspace/core/repositories";
import { computed, ref, shallowReactive, shallowRef, useTemplateRef, watch } from "vue";
import { Button } from "@/components/ui/button";
import { webPullActivity } from "../api/activity";
import { useRequestTerms } from "../repository/provider-presentation";
import { useWorkspace } from "../workspace/workspace";
import { type DiffAnnotation, patchAnnotations } from "./annotations";
import { bindCommentDrag, createDiffSelection, type SelectedRows } from "./comment-drag";
import DiffNote from "./DiffNote.vue";
import type { DisplayPatch } from "./display-change";
import EditorCommentZones from "./EditorCommentZones.vue";
import type { showUnifiedPatch } from "./editor/monaco";
import { splitHunks } from "./hunks";
import LineCommentMenu from "./LineCommentMenu.vue";
import { type CommentMenuRequest, preferUpdatedContext, unifiedLocation } from "./line-comments";
import { lineDiscussion } from "./line-discussion";
import { locateComments } from "./provider-comments";
import SplitDiffBlock from "./SplitDiffBlock.vue";
import UserComments from "./UserComments.vue";

const props = defineProps<{
  change: DisplayPatch;
  report?: FileReport;
  comments: InlineComment[];
  pullUrl?: string;
  revision?: string;
  sourceLocation?: SourceLocation;
}>();
const emit = defineEmits<{ explain: [selection: LineChatSelection]; sourceReady: [] }>();
const terms = useRequestTerms();
function diffActivity(action: "renderExtendedDiff" | "renderSplitDiff" | "prepareFileLink" | "handOffLink") {
  const pull = props.pullUrl ? parsePullRequestUrl(props.pullUrl) : undefined;
  return webPullActivity(action, pull?.repository, pull?.number);
}
const chatSelection = computed(() => lineDiscussion(props.change, props.revision, !props.pullUrl));
const lineAction = computed(() => props.pullUrl ? `Comment on ${terms.short} (opens in browser)` : chatSelection.value ? "Explain these lines" : undefined);
const menu = useTemplateRef<InstanceType<typeof LineCommentMenu>>("commentMenu");
const coordinates = computed(() => sourceDiffLines(props.change.patch));
const selectionNotice = ref("");
const extended = ref(false);
watch(() => props.sourceLocation, () => { extended.value = false; });
function marksSource(row: number) {
  const source = props.sourceLocation;
  if (!source) return false;
  const line = coordinates.value.get(row);
  if (line?.hunk !== source.hunk) return false;
  if (!source.range) return true;
  const { side, startLine, endLine } = source.range;
  const number = line[side];
  return number !== undefined && number >= startLine && number <= endLine;
}
const commentZones = shallowReactive(new Map<HTMLElement, InlineComment[]>());
const fullPatch = computed(() => props.change.patch + (props.change.extra ?? ""));
const placed = computed(() => locateComments(
  extended.value && props.comments.length ? sourceDiffLines(fullPatch.value) : coordinates.value, props.comments,
));
const extendedEditor = shallowRef<ReturnType<typeof showUnifiedPatch>>();
const extendedHost = useTemplateRef<HTMLElement>("extendedHost");
const extendedError = ref(false);
watch(extendedHost, async (host, _, cleanup) => {
  if (!host || !props.change.extra) return;
  let active = true;
  cleanup(() => { active = false; extendedEditor.value?.dispose(); extendedEditor.value = undefined; });
  extendedError.value = false;
  try {
    const { showUnifiedPatch } = await import("./editor/monaco");
    if (active) extendedEditor.value = showUnifiedPatch(host, fullPatch.value, commentZones);
  } catch (error) {
    if (active) {
      diffActivity("renderExtendedDiff")("failed", undefined, error);
      extendedError.value = true;
    }
  }
}, { flush: "post" });
watch([extendedEditor, placed], ([view, comments]) => view?.annotate(comments.rows), { flush: "post" });
const linkFor = shallowRef<(location: DiffLineRange) => string>();
const linkError = ref("");
watch(() => [props.pullUrl, props.change] as const, async ([pull, file], _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  selectionNotice.value = "";
  linkFor.value = undefined;
  linkError.value = "";
  if (!pull) return;
  try {
    // Prepare the file hash before a click so opening the website keeps browser user activation.
    const link = await preparePullDiffLink(pull, file);
    if (current) linkFor.value = link;
  } catch (error) {
    if (current) {
      diffActivity("prepareFileLink")("failed", undefined, error);
      linkError.value = `No direct link to these lines. Open the ${terms.short} and find the file there.`;
    }
  }
}, { immediate: true, flush: "sync" });
function openMenu(request: CommentMenuRequest, rows?: SelectedRows) {
  menu.value?.open({
    ...request, location: preferUpdatedContext(coordinates.value, request.location),
    selection: chatSelection.value?.(request.location, rows),
  });
}
function openLine(selected: DiffLineRange, rows?: SelectedRows) {
  if (!props.pullUrl) {
    const selection = chatSelection.value?.(selected, rows);
    if (selection) emit("explain", selection);
    return;
  }
  const location = preferUpdatedContext(coordinates.value, selected);
  const pr = linkFor.value?.(location);
  if (!pr) {
    selectionNotice.value = linkError.value || "The file link is loading. Try again in a moment.";
    return;
  }
  selectionNotice.value = "";
  window.open(pr, "_blank", "noopener,noreferrer");
  if (!window.desktopApi) diffActivity("handOffLink")("completed");
}
function outsideLink(range: DiffLineRange) {
  if (props.pullUrl?.startsWith("https://dev.azure.com/"))
    return azureFileSelectionUrl(props.pullUrl, props.change, range, true);
  return linkFor.value?.(range);
}
function selectedLocation(line: HTMLElement, saved?: SelectedRows) {
  const clicked = Number(line.dataset.patchRow);
  if (!coordinates.value.has(clicked)) return;
  const rows = saved ?? rowBinding?.selectionFor(clicked);
  let first = rows?.first ?? clicked, last = rows?.last ?? clicked;
  const selection = window.getSelection();
  if (!rows && selection?.rangeCount && !selection.isCollapsed) {
    const range = selection.getRangeAt(0);
    if (range.intersectsNode(line)) {
      const index = (node: Node) => {
        const row = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>("[data-patch-row]");
        return row && root.value?.contains(row) ? Number(row.dataset.patchRow) : NaN;
      };
      first = index(range.startContainer);
      last = index(range.endContainer);
      if (range.endOffset === 0 && last > first) last--;
      if (clicked > last) first = last = clicked;
    }
  }
  const location = unifiedLocation(coordinates.value, first, last);
  if (!location) {
    selectionNotice.value = "Select lines within a single change block.";
    return;
  }
  selectionNotice.value = "";
  return { location, rows: { first, last } };
}
function openUnifiedLine(row: number, saved?: SelectedRows) {
  const line = root.value?.querySelector<HTMLElement>(`[data-patch-row="${row}"]`);
  const target = line && selectedLocation(line, saved);
  if (target) {
    rowBinding?.remember(target.rows);
    openLine(target.location, target.rows);
  }
}
function unifiedMenu(event: MouseEvent) {
  if (!lineAction.value) return;
  const line = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-patch-row]") : null;
  if (!line || !coordinates.value.has(Number(line.dataset.patchRow))) return;
  event.preventDefault();
  const target = selectedLocation(line);
  if (!target) return;
  rowBinding?.remember(target.rows);
  const rect = line.getBoundingClientRect();
  openMenu({ location: target.location, x: event.clientX || rect.left, y: event.clientY || rect.bottom }, target.rows);
}
const parsed = computed(() => splitHunks(props.change.patch));
const hasSplit = computed(() => parsed.value.some(block => block.hunk));
const notes = computed(() => patchAnnotations(props.change, props.report));
const outsideNotes = computed(() => props.report?.findings.filter(f => !notes.value.some(n =>
  n.side === f.side && n.startLine === f.startLine && n.endLine === f.endLine && n.comment === f.comment)) ?? []);
const rows = computed(() => {
  const lines = props.change.patch.split("\n").map((text, i) => ({
    text, line: coordinates.value.get(i), marked: false, notes: [] as DiffAnnotation[],
  }));
  for (const note of notes.value) {
    for (const i of note.patchLines) lines[i].marked = true;
    lines[note.patchLines[note.patchLines.length - 1]].notes.push(note);
  }
  return lines;
});
const workspace = useWorkspace();
const root = ref<HTMLElement>();
const selection = createDiffSelection();
const selectedRows = ref<SelectedRows>();
let rowBinding: ReturnType<typeof bindCommentDrag> | undefined;
useEventListener(root, "contextmenu", unifiedMenu);
useEventListener(root, "keydown", (event) => {
  if ((event.key === "Escape" || /^(Arrow|Home|End|Page)/.test(event.key))
    && event.target instanceof Element && event.target.closest(".unified-row, .monaco-comparison"))
    selection.active = undefined;
}, { capture: true });
watch([root, lineAction], ([element, action], _, cleanup) => {
  if (!element || !action) return;
  rowBinding = bindCommentDrag(element, selection, "unified", (event) => {
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const row = hit?.closest<HTMLElement>("[data-patch-row]");
    if (!row || !element.contains(row) || !coordinates.value.has(Number(row.dataset.patchRow))) return;
    return { row: Number(row.dataset.patchRow), icon: !!hit?.closest("button:enabled") };
  }, rows => { selectedRows.value = rows; }, openUnifiedLine);
  cleanup(() => { rowBinding?.dispose(); rowBinding = undefined; selectedRows.value = undefined; });
}, { flush: "post" });
const editors = useTemplateRef<InstanceType<typeof SplitDiffBlock>[]>("editors");
const failed = ref(false);
const mode = computed(() => failed.value ? "inline" : (workspace.diffLayout ?? (workspace.narrow ? "inline" : "split")));
const split = computed(() => mode.value === "split" && hasSplit.value);
const blocks = computed(() => split.value
  ? parsed.value
  : [{ offset: 0, length: rows.value.length, hunk: undefined }]);
function chooseLayout(layout: "inline" | "split") {
  failed.value = false;
  workspace.diffLayout = layout;
}
function showUnifiedOnFailure(error: unknown) {
  if (!failed.value) diffActivity("renderSplitDiff")("failed", undefined, error);
  failed.value = true;
}
function goTo(id: number) {
  const note = notes.value[id];
  if (!note) return;
  const block = editors.value?.find(({ id }) => id === note.hunk);
  if (block) return block.reveal(note);
  const element = root.value?.querySelector<HTMLElement>(`.file-diff [data-note="${note.id}"]`);
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: "center" });
}
</script>

<template>
  <div ref="root" class="file-comparison">
    <EditorCommentZones :zones="commentZones" />
    <LineCommentMenu v-if="lineAction" ref="commentMenu" :pull="pullUrl" :link-for="linkFor" @explain="emit('explain', $event)" />
    <div v-if="outsideNotes.length" class="px-3 py-2 text-sm"><strong>Hodges review notes outside this excerpt</strong>
      <p v-for="note in outsideNotes" :key="`${note.side}:${note.startLine}:${note.area}`">
        <component :is="pullUrl ? 'a' : 'span'" :class="{ 'text-primary underline': pullUrl }" :target="pullUrl ? '_blank' : undefined" :rel="pullUrl ? 'noopener noreferrer' : undefined" :href="outsideLink({ side: note.side, start: note.startLine, end: note.endLine })">{{ note.side === "after" ? "Added" : "Removed" }} line {{ note.startLine }}</component>: {{ note.comment }}
      </p>
    </div>
    <div v-if="change.extra" class="px-3 py-2">
      <Button type="button" size="sm" variant="outline" :aria-expanded="extended" @click="extended = !extended">
        {{ extended ? "Back to review excerpt" : change.displayComplete ? "Show full unified diff" : "Show larger unified excerpt" }}
      </Button>
    </div>
    <template v-if="extended">
      <p class="muted px-3 py-2 text-xs">Return to the review excerpt to see user comments, read Hodges review notes or select lines for discussion.</p>
      <div v-if="!extendedError" ref="extendedHost" class="relative h-96 min-w-0 overflow-hidden"></div>
      <p v-else role="alert" class="notice mx-3">The extended diff viewer could not load. Return to the review excerpt or open the {{ terms.short }}.</p>
    </template>
    <template v-else>
    <div v-if="hasSplit" class="comparison-tools">
      <fieldset class="segmented">
        <legend class="sr-only">Comparison layout</legend>
        <button
          type="button"
          :aria-pressed="mode === 'split'"
          @click="chooseLayout('split')"
        >
          Side by side
        </button>
        <button
          type="button"
          :aria-pressed="mode === 'inline'"
          @click="chooseLayout('inline')"
        >
          Inline
        </button>
      </fieldset>
    </div>
    <p v-if="pullUrl" class="muted pb-2 pl-3 text-xs">Drag to select lines. Use the comment icon to open the {{ terms.short }} in your browser.<span v-if="terms.short === 'MR'"> GitLab jumps to the first selected line.</span><span v-if="chatSelection"> To ask Hodges instead, right-click and choose <strong>Explain these lines</strong>.</span></p>
    <p v-else-if="chatSelection" class="muted pb-2 pl-3 text-xs">Drag to select lines, then use the speech bubble or right-click and choose <strong>Explain these lines</strong> to ask Hodges about the branch diff.</p>
    <nav v-if="notes.length" class="note-nav" aria-label="Hodges review notes">
      <strong>{{ notes.length }} Hodges review {{ notes.length === 1 ? "note" : "notes" }}</strong>
      <button type="button" @click="goTo(0)">
        {{ notes.length === 1 ? "Jump to note" : "Jump to first note" }}
      </button>
    </nav>
    <p v-if="selectionNotice" role="status" class="notice">{{ selectionNotice }}</p>
    <p v-if="linkError" role="status" class="notice">{{ linkError }}</p>
    <p v-if="failed" role="alert">
      The side-by-side editor could not load. Showing the inline diff instead.
    </p>
    <p v-if="!hasSplit">
      This preview has no complete change block to compare side by side. Showing
      the inline diff.
    </p>
    <div v-if="split" class="comparison-labels">
      <span><strong>Before</strong> · {{ change.previousPath ?? change.path }}</span>
      <span><strong>After</strong> · {{ change.path }}</span>
    </div>
    <template v-for="block in blocks" :key="block.offset">
      <SplitDiffBlock
        v-if="block.hunk"
        ref="editors"
        :class="{ 'source-block': block.hunk.id === sourceLocation?.hunk && !sourceLocation.range }"
        :source-range="block.hunk.id === sourceLocation?.hunk ? sourceLocation.range : undefined"
        @source-ready="emit('sourceReady')"
        :hunk="block.hunk"
        :selection="selection"
        :comment-label="lineAction"
        :old-path="change.previousPath ?? change.path"
        :new-path="change.path"
        :notes="notes.filter(note => note.hunk === block.hunk?.id)"
        :comments="placed.hunks.get(block.hunk.id) ?? []"
        :comment-zones="commentZones"
        @navigate="goTo"
        @comment-menu="openMenu"
        @open-line="openLine"
        @failed="showUnifiedOnFailure"
      />
      <div v-else class="file-diff">
        <p v-if="split" class="muted">Inline excerpt</p>
        <template v-for="({ text, line, marked, notes: attached }, i) in rows.slice(block.offset, block.offset + block.length)" :key="i">
          <div class="unified-row" :data-patch-row="block.offset + i" :class="{ 'source-block': marksSource(block.offset + i), added: line && !line.before, removed: line && !line.after, 'comment-range': selectedRows && block.offset + i >= selectedRows.first && block.offset + i <= selectedRows.last, 'comment-end': selectedRows?.last === block.offset + i }">
            <button v-if="line && lineAction" type="button" :disabled="!!pullUrl && !linkFor" :aria-label="lineAction" :title="lineAction" @click="$event.detail === 0 && openUnifiedLine(block.offset + i)"><MessageSquare aria-hidden="true" /></button>
            <span class="line-number" title="Before"><span v-if="line?.before" class="sr-only">Before line </span>{{ line?.before }}</span>
            <span class="line-number" title="After"><span v-if="line?.after" class="sr-only">After line </span>{{ line?.after }}</span>
            <pre :class="{ hunk: text.startsWith('@@'), 'annotated-line': marked }"><code>{{ text || " " }}</code></pre>
          </div>
          <DiffNote v-for="note in attached" :key="note.id" :note="note" @navigate="goTo" />
          <UserComments v-if="placed.rows.has(block.offset + i)" :comments="placed.rows.get(block.offset + i) ?? []" />
        </template>

      </div>
    </template>
    </template>
    <details v-if="placed.outside.length" class="px-3 py-2 text-sm">
      <summary>User comments outside this excerpt ({{ placed.outside.length }})</summary>
      <UserComments :comments="placed.outside" />
    </details>
  </div>
</template>
