<script setup lang="ts">
import { PanelLeftClose, PanelLeftOpen } from "@lucide/vue";
import { useElementSize } from "@vueuse/core";
import { gitObjectIdFor, type PullSummary, parseRepository } from "@workspace/core/repositories";
import type { SplitterPanel } from "reka-ui";
import { computed, nextTick, provide, ref, useTemplateRef, watch } from "vue";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { webActivity } from "../api/activity";
import BranchDetails from "../branches/BranchDetails.vue";
import { branchFileReviews } from "../branches/branch-file-list";
import { reviewReferences } from "../content/MarkdownText";
import { requestTerms, requestTermsKey } from "../repository/provider-presentation";
import { useConversationNavigation } from "../review/chat/conversation-navigation";
import ReviewChatPanel from "../review/chat/ReviewChatPanel.vue";
import { queueWidth } from "./divider-position";
import PullDetails from "./PullDetails.vue";
import PullList from "./PullList.vue";
import type { PullWorkspaceController } from "./pull-workspace";
import { useWorkspace } from "./workspace";

const workspace = useWorkspace();
const initialQueueWidth = workspace.readQueueWidth();
const props = defineProps<{ controller: PullWorkspaceController }>();
const { repository, branches, selected, selectedFile, details, pullQueue, pullReviews, fileReviews, currentChatIds, open, close } = props.controller;
const selectedBranch = branches.selected;
const terms = requestTerms(repository);
const objectId = gitObjectIdFor(parseRepository(repository).provider);
provide(requestTermsKey, terms);
const selectedReview = computed(() => selected.value && pullReviews.value?.states.get(selected.value.number));
const items = computed(() => pullQueue.value?.items.value ?? []);
provide(reviewReferences, computed(() => ({
  repository,
  pulls: new Set(items.value.map(pr => pr.number)),
  commits: new Set((selectedBranch.value ? branches.comparison.value?.commits.items.map(commit => commit.id) ?? [] : [
    ...(details.value?.commits.items.map(commit => commit.id) ?? []),
    details.value?.headCommit, selectedReview.value?.outdatedHead,
  ]).filter(objectId).map(hash => hash.toLowerCase())),
})));
const detailPane = ref<HTMLElement>();
const detailLayout = useTemplateRef<{ $el: HTMLElement }>("detailLayout");
const { width: detailWidth } = useElementSize(() => detailLayout.value?.$el);
const stackedChat = computed(() => detailWidth.value <= 736);
const tab = ref("overview");
const branchTab = ref("overview");
const branchFile = ref<string>();
const branchFiles = branchFileReviews(branches);
const pullChat = useConversationNavigation(() => selected.value?.number, tab, selectedFile, () => details.value?.files.items,
  path => fileReviews.value?.visibleFile(path)?.report.chatId, detailPane);
const branchChat = useConversationNavigation(() => selectedBranch.value, branchTab, branchFile, () => branches.comparison.value?.files.items,
  branchFiles.currentChatId, detailPane);
watch(selectedBranch, () => { branchFile.value = undefined; branchTab.value = "overview"; }, { flush: "sync" });
const chat = computed(() => selectedBranch.value ? branchChat : pullChat);
const subject = computed(() => selectedBranch.value ?? selected.value?.number);
const visibleChat = computed(() => chat.value.target.value);
const queue = ref<HTMLElement>();
const queuePanel = useTemplateRef<InstanceType<typeof SplitterPanel>>("queuePanel");
watch(() => workspace.queueCollapsed, collapsed => {
  if (collapsed) queuePanel.value?.collapse();
  else queuePanel.value?.expand();
});
watch([() => selectedBranch.value ? undefined : selected.value, selectedBranch], ([pr, branch], _, onCleanup) => {
  workspace.selectedPull = pr;
  workspace.mobileQueueVisible = !pr && !branch;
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
  if (!selectedBranch.value) close();
  workspace.mobileQueueVisible = true;
  await nextTick();
  (row ?? queue.value)?.focus();
}
function openPull(pr: PullSummary, focusDetails = false) {
  if (!selectedBranch.value || selected.value?.number !== pr.number) tab.value = "overview";
  detailPane.value?.scrollTo(0, 0);
  void open(pr);
  workspace.mobileQueueVisible = false;
  if (workspace.narrow || focusDetails) requestAnimationFrame(() => detailPane.value?.focus());
}
function openBranch(name: string) {
  void branches.open(name);
  workspace.mobileQueueVisible = false;
  detailPane.value?.scrollTo(0, 0);
  if (workspace.narrow) requestAnimationFrame(() => detailPane.value?.focus());
}
async function openErrorDetails() {
  const finish = webActivity("openRepositoryError");
  branches.close();
  close();
  await nextTick();
  workspace.mobileQueueVisible = false;
  await nextTick();
  detailPane.value?.scrollTo(0, 0);
  detailPane.value?.focus();
  finish("completed");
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
      <aside ref="queue" tabindex="-1" class="queue workspace-scroll" :aria-label="`Branches and ${terms.noun}s`" :inert="!workspace.queueVisible">
        <PullList :controller="controller" @open="openPull" @branch="openBranch" @error-details="openErrorDetails" />
      </aside>
    </ResizablePanel>
    <div v-if="!workspace.narrow" class="queue-edge" :class="{ 'is-collapsed': workspace.queueCollapsed }">
      <Button type="button" size="icon-sm" variant="ghost" aria-controls="review-queue"
        :aria-expanded="workspace.queueVisible" :aria-label="`${workspace.queueVisible ? 'Hide' : 'Show'} sidebar`"
        :title="`${workspace.queueVisible ? 'Hide' : 'Show'} sidebar`"
        @click="workspace.queueVisible = !workspace.queueVisible">
        <PanelLeftClose v-if="workspace.queueVisible" /><PanelLeftOpen v-else />
      </Button>
    </div>
    <ResizableHandle
      v-show="!workspace.narrow"
      :disabled="workspace.narrow"
      with-handle
      class="workspace-grip"
      title="Resize sidebar"
      aria-label="Resize sidebar"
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
            :aria-label="selectedBranch ? 'Branch details' : `${terms.title} details`"
          >
            <BranchDetails v-if="selectedBranch" :key="selectedBranch" v-model:tab="branchTab" v-model:selected-file="branchFile" :controller="branches"
              :can-create-pull="pullQueue?.canCreatePull(selectedBranch)"
              :file-reviews="branchFiles" :narrow="workspace.narrow" :chat-open="!!visibleChat" @toggle-chat="chat.toggle" @chat="chat.open" @back="returnToQueue" />
            <PullDetails v-else v-model:tab="tab" :controller="controller" :chat-open="!!visibleChat" @toggle-chat="chat.toggle" @chat="chat.open" @back="returnToQueue" />
          </section>
        </ResizablePanel>
        <ResizableHandle v-show="visibleChat" :disabled="!visibleChat" with-handle class="workspace-grip"
          title="Resize conversations panel" aria-label="Resize conversations panel" />
        <ResizablePanel v-if="subject !== undefined && visibleChat" id="review-conversation" :order="2" :default-size="stackedChat ? 48 : 36" :min-size="30" :max-size="60">
          <ReviewChatPanel :key="subject" :target="visibleChat" :repository="repository" :subject="subject" :revision="selectedBranch ? branches.comparison.value?.revision : details?.revision"
            :current-ids="selectedBranch ? branchFiles.currentChatIds.value : currentChatIds" :titles="controller.chatTitles" :note-discussion="selectedBranch ? branchFiles.noteDiscussion : fileReviews?.noteDiscussion"
            @open-history="chat.openHistory" @close="chat.close" />
        </ResizablePanel>
      </ResizablePanelGroup>
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
