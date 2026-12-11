<script setup lang="ts">
import { PanelLeftClose, PanelLeftOpen } from "@lucide/vue";
import { useElementSize } from "@vueuse/core";
import type { LineChatSelection, ReviewChatSummary } from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import type { SplitterPanel } from "reka-ui";
import { computed, nextTick, provide, ref, useTemplateRef, watch } from "vue";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { reviewReferences } from "../content/MarkdownText";
import { requestTerms, requestTermsKey } from "../repository/provider-presentation";
import type { ChatTarget } from "../review/chat/chat-target";
import ReviewChatPanel from "../review/chat/ReviewChatPanel.vue";
import PullDetails from "./PullDetails.vue";
import PullList from "./PullList.vue";
import type { PullWorkspaceController } from "./pull-workspace";
import { queueWidth, useWorkspace } from "./workspace";

const workspace = useWorkspace();
const initialQueueWidth = workspace.readQueueWidth();
const props = defineProps<{ controller: PullWorkspaceController }>();
const { repository, selected, selectedFile, details, pullQueue, pullReviews, fileReviews, currentChatIds, open, close } = props.controller;
const terms = requestTerms(repository);
provide(requestTermsKey, terms);
const selectedReview = computed(() => selected.value && pullReviews.value?.states.get(selected.value.number));
const items = computed(() => pullQueue.value?.items.value ?? []);
provide(reviewReferences, computed(() => ({
  repository,
  pulls: new Set(items.value.map(pr => pr.number)),
  commits: new Set([
    ...(details.value?.commits.items.map(commit => commit.id) ?? []),
    details.value?.headCommit, selectedReview.value?.outdatedHead,
  ].filter((hash): hash is string => !!hash && /^[a-f0-9]{40}$/i.test(hash)).map(hash => hash.toLowerCase())),
})));
const detailPane = ref<HTMLElement>();
const detailLayout = useTemplateRef<{ $el: HTMLElement }>("detailLayout");
const { width: detailWidth } = useElementSize(() => detailLayout.value?.$el);
const stackedChat = computed(() => detailWidth.value <= 736);
const tab = ref("overview");
const chatTarget = ref<ChatTarget>();
let chatTrigger: HTMLElement | null = null;
function showChat(target: ChatTarget) {
  chatTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  chatTarget.value = target;
}
function openChat(id?: string, lines?: LineChatSelection) {
  showChat({ id, lines });
}
function toggleChat() {
  if (!chatTarget.value) return showChat({});
  chatTarget.value = undefined;
  chatTrigger = null;
}
function openHistory(thread: ReviewChatSummary) {
  if (thread.filePath) {
    if (details.value?.files.items.some(file => file.path === thread.filePath)) {
      tab.value = "files";
      selectedFile.value = thread.filePath;
    } else selectedFile.value = undefined;
  }
  // Selecting a file normally follows its latest discussion. Here the reader chose an exact thread.
  chatTarget.value = { id: thread.id };
}
function restoreChatFocus() {
  chatTarget.value = undefined;
  const target = chatTrigger?.isConnected && chatTrigger.getClientRects().length ? chatTrigger : detailPane.value;
  target?.focus({ preventScroll: true });
  chatTrigger = null;
}
watch(() => selected.value?.number, () => {
  chatTarget.value = undefined;
  chatTrigger = null;
});
watch(selectedFile, file => {
  if (!chatTarget.value || tab.value !== "files") return;
  const report = file && fileReviews.value?.visibleFile(file)?.report;
  chatTarget.value = file ? { file, reviewId: report && !report.previous ? report.chatId : undefined } : {};
  chatTrigger = null;
}, { flush: "sync" });
watch(tab, (_, previous) => {
  if (previous === "files" && chatTarget.value) chatTarget.value = {};
});
const queue = ref<HTMLElement>();
const queuePanel = useTemplateRef<InstanceType<typeof SplitterPanel>>("queuePanel");
watch(() => workspace.queueCollapsed, collapsed => {
  if (collapsed) queuePanel.value?.collapse();
  else queuePanel.value?.expand();
});
watch(selected, (pr, _, onCleanup) => {
  workspace.selectedPull = pr;
  workspace.mobileQueueVisible = !pr;
  onCleanup(() => {
    if (workspace.selectedPull === pr) workspace.selectedPull = undefined;
  });
}, { immediate: true });
let drag: { id: number; origin: number; size: number; width: number } | undefined;
function startResize(event: PointerEvent) {
  if (drag || !event.isPrimary || event.button !== 0 || !queuePanel.value) return;
  const handle = event.currentTarget as HTMLElement;
  const width = (handle.parentElement?.getBoundingClientRect().width ?? 0) - handle.getBoundingClientRect().width;
  if (width <= 0) return;
  drag = { id: event.pointerId, origin: event.clientX, size: queuePanel.value.getSize(), width };
  handle.setPointerCapture(event.pointerId);
  handle.focus();
  event.preventDefault();
}
function moveResize(event: PointerEvent) {
  if (drag?.id === event.pointerId)
    queuePanel.value?.resize(drag.size + (event.clientX - drag.origin) * 100 / drag.width);
}
async function returnToQueue() {
  const row = queue.value?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
  close();
  await nextTick();
  (row ?? queue.value)?.focus();
}
function openDetails(pr: PullSummary) {
  tab.value = "overview";
  detailPane.value?.scrollTo(0, 0);
  void open(pr);
}
function openPull(pr: PullSummary, focusDetails = false) {
  openDetails(pr);
  workspace.mobileQueueVisible = false;
  if (workspace.narrow || focusDetails) requestAnimationFrame(() => detailPane.value?.focus());
}
</script>

<template>
  <ResizablePanelGroup
    direction="horizontal"
    class="workspace"
    :data-queue="workspace.mobileQueueVisible ? 'open' : 'closed'"
  >
    <ResizablePanel
      ref="queuePanel"
      id="review-queue"
      class="queue-panel"
      :default-size="initialQueueWidth"
      :min-size="queueWidth.min"
      :max-size="queueWidth.max"
      collapsible
      @collapse="workspace.queueCollapsed = true"
      @expand="workspace.queueCollapsed = false"
      @resize="(width, previous) => previous !== undefined && width > 0 && workspace.saveQueueWidth(width)"
    >
      <aside ref="queue" tabindex="-1" class="queue workspace-scroll" :aria-label="`${terms.title} list`" :inert="!workspace.queueVisible">
        <PullList :controller="controller" @open="openPull" />
      </aside>
    </ResizablePanel>
    <div v-if="!workspace.narrow" class="queue-edge" :class="{ 'is-collapsed': workspace.queueCollapsed }">
      <Button type="button" size="icon-sm" variant="ghost" aria-controls="review-queue"
        :aria-expanded="workspace.queueVisible" :aria-label="`${workspace.queueVisible ? 'Hide' : 'Show'} ${terms.short} list`"
        :title="`${workspace.queueVisible ? 'Hide' : 'Show'} ${terms.short} list`"
        @click="workspace.queueVisible = !workspace.queueVisible">
        <PanelLeftClose v-if="workspace.queueVisible" /><PanelLeftOpen v-else />
      </Button>
    </div>
    <ResizableHandle
      v-show="!workspace.narrow"
      :disabled="workspace.narrow"
      with-handle
      class="workspace-grip"
      :title="`Resize ${terms.short} list`"
      :aria-label="`Resize ${terms.short} list`"
      @pointerdown="startResize"
      @pointermove="moveResize"
      @lostpointercapture="drag = undefined"
    />
    <ResizablePanel ref="detailLayout" id="review-detail" class="detail-panel" :default-size="100 - initialQueueWidth">
      <ResizablePanelGroup :direction="stackedChat ? 'vertical' : 'horizontal'" auto-save-id="hodges.review-chat">
        <ResizablePanel id="review-content" :order="1">
          <section
            ref="detailPane"
            tabindex="-1"
            class="detail-pane workspace-scroll"
            :aria-label="`${terms.title} details`"
          >
            <PullDetails v-model:tab="tab" :controller="controller" :chat-open="!!chatTarget" @toggle-chat="toggleChat" @chat="openChat" @back="returnToQueue" />
          </section>
        </ResizablePanel>
        <ResizableHandle v-show="chatTarget" :disabled="!chatTarget" with-handle class="workspace-grip"
          title="Resize conversations panel" aria-label="Resize conversations panel" />
        <ResizablePanel v-if="selected && chatTarget" id="review-conversation" :order="2" :default-size="stackedChat ? 48 : 36" :min-size="30" :max-size="60">
          <ReviewChatPanel :key="selected.number" :target="chatTarget" :repository="repository" :pull-number="selected.number" :revision="details?.revision" :current-ids="currentChatIds" :titles="controller.chatTitles" :note-discussion="fileReviews?.noteDiscussion" @open-history="openHistory" @close="restoreChatFocus" />
        </ResizablePanel>
      </ResizablePanelGroup>
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
