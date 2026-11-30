<script setup lang="ts">
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Layers,
  MessagesSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  UserRound,
  X,
} from "@lucide/vue";
import { useElementSize } from "@vueuse/core";
import type { DescriptionVerdict, LineChatSelection } from "@workspace/core/contracts";
import {
  type PullSummary,
  parseRepository,
  pullPageSize,
  pullRequestUrl,
} from "@workspace/core/repositories";
import { highestReviewLevel, type RiskLevel } from "@workspace/core/risk";
import type { SplitterPanel } from "reka-ui";
import { computed, nextTick, provide, ref, useTemplateRef, watch } from "vue";
import { RouterLink } from "vue-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ChangedFiles from "../components/ChangedFiles.vue";
import CommitList from "../components/CommitList.vue";
import MarkdownText, { reviewReferences } from "../components/MarkdownText";
import PullQueueFilters from "../components/PullQueueFilters.vue";
import PullQueueRow from "../components/PullQueueRow.vue";
import PullReviewSummary from "../components/PullReviewSummary.vue";
import PullStatusBadges from "../components/PullStatusBadges.vue";
import RemoveRepositoryButton from "../components/RemoveRepositoryButton.vue";
import ReportCard from "../components/ReportCard.vue";
import RepositoryLink from "../components/RepositoryLink.vue";
import RepositoryPicker from "../components/RepositoryPicker.vue";
import ReviewChatPanel from "../components/ReviewChatPanel.vue";
import ReviewProgress from "../components/ReviewProgress.vue";
import RiskPill from "../components/RiskPill.vue";
import { groupChangedFiles, nearbyPreviews, type RankedGroup, summariseFileReviews } from "../review/file-reviews";
import { currentDescriptionStatus, missingDescriptionReason } from "../review/pull-reviews";
import type { usePullWorkspace } from "../review/pull-workspace";
import { queueAssessment } from "../review/queue-assessments";
import { useSession } from "../stores/session";
import { queueWidth, useWorkspace } from "../stores/workspace";

const workspace = useWorkspace();
const initialQueueWidth = workspace.readQueueWidth();
const session = useSession();
const props = defineProps<{ controller: ReturnType<typeof usePullWorkspace> }>();
const { repository, selected, selectedFile, details, detailError, pullQueue, pullReviews, fileReviews, commitReviews, commitsByPull, currentChatIds, cancelReview, open, refreshDetails, retryDetails, close } = props.controller;
const repo = parseRepository(repository);
const selectedReview = computed(() => selected.value && pullReviews.value?.states.get(selected.value.number));
const reviewCounts = computed(() => summariseFileReviews(details.value?.files.items ?? [], fileReviews.value?.completed));
const descriptionStatus = computed(() => currentDescriptionStatus(selectedReview.value, details.value?.descriptionKey));
const descriptionBadges = {
  Clear: { level: "low", meaning: "The title and description tell you what changed." },
  "Good description": { level: "ok", meaning: "The description tells you what changed and adds useful detail, like why it matters or who it affects." },
  Misleading: { level: "risky", meaning: "The wording leaves out or downplays something important, so you might expect a different change." },
  Incorrect: { level: "dangerous", meaning: "The title or description says something about the main change that the reviewed files show is not true." },
} satisfies Record<DescriptionVerdict, { level: RiskLevel; meaning: string }>;
const fileActivity = computed(() => fileReviews.value?.activity.value);
const awaitingFileResults = computed(() => selectedReview.value?.phase === "files");
const fileRisk = computed(() => highestReviewLevel(
  details.value?.files.items.map(({ path }) => fileReviews.value?.completed.get(path)?.report.level) ?? [],
));
const commitRisk = computed(() => commitReviews.value?.current.report?.level);
const page = ref(1);
const items = computed(() => pullQueue.value?.items.value ?? []);
const selectedQueueItem = computed(() => items.value.find(pr => pr.number === selected.value?.number));
const approvedByMe = computed(() => (selectedQueueItem.value ?? details.value ?? selected.value)?.approvedByMe);
const hasComments = computed(() => selectedQueueItem.value?.hasComments === undefined
  ? details.value?.hasComments : selectedQueueItem.value.hasComments);
provide(reviewReferences, computed(() => ({
  repository,
  pulls: new Set(items.value.map(pr => pr.number)),
  commits: new Set([
    ...(details.value?.commits.items.map(commit => commit.id) ?? []),
    details.value?.headCommit, selectedReview.value?.outdatedHead,
  ].filter((hash): hash is string => !!hash && /^[a-f0-9]{40}$/i.test(hash)).map(hash => hash.toLowerCase())),
})));
const filteredItems = computed(() => pullQueue.value?.filteredItems.value ?? []);
const pageCount = computed(() => Math.max(1, Math.ceil(filteredItems.value.length / pullPageSize)));
const pageItems = computed(() => filteredItems.value.slice((page.value - 1) * pullPageSize, page.value * pullPageSize).map(pr => ({
  pr,
  assessment: queueAssessment(pr, pullReviews.value?.states.get(pr.number), selected.value?.number === pr.number ? details.value : undefined),
})));
watch(() => pullQueue.value?.tags.value, () => { page.value = 1; });
watch(pageCount, count => { if (page.value > count) page.value = count; });
const refreshing = computed(() => pullQueue.value?.busy.value);
const queueError = computed(() => pullQueue.value?.error.value);
const detailPane = ref<HTMLElement>();
const detailLayout = useTemplateRef<{ $el: HTMLElement }>("detailLayout");
const { width: detailWidth } = useElementSize(() => detailLayout.value?.$el);
const stackedChat = computed(() => detailWidth.value <= 736);
const chatTarget = ref<{ id?: string; lines?: LineChatSelection }>();
let chatTrigger: HTMLElement | null = null;
function openChat(id?: string, lines?: LineChatSelection) {
  chatTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  chatTarget.value = { id, lines };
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
const tab = ref("overview");
const fileGroups = computed(() => groupChangedFiles(details.value?.files.items ?? []));
const rankedGroups = computed<RankedGroup[]>((previous) => {
  const reviews = fileReviews.value;
  return reviews ? fileGroups.value.map(({ label, files }) => ({
    label,
    ranked: reviews.rankFiles(files, selectedFile.value, previous?.find(group => group.label === label)?.ranked),
  })) : [];
});
watch([fileReviews, () => nearbyPreviews(rankedGroups.value.flatMap(group => group.ranked), selectedFile.value)],
  ([reviews, paths]) => reviews?.preload(paths), { flush: "post" });
const selectedCommit = ref<string>();
watch(details, () => {
  selectedCommit.value = undefined;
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
function openPull(pr: PullSummary) {
  openDetails(pr);
  workspace.mobileQueueVisible = false;
  if (workspace.narrow) requestAnimationFrame(() => detailPane.value?.focus());
}
function goToPage(index: number) {
  page.value = index;
  close();
}
</script>

<template>
  <Teleport v-if="refreshing !== undefined" defer to="#pr-refresh-status">
    <span class="ms-3 inline-flex items-center gap-1">
      <RefreshCw aria-hidden="true" class="size-3 motion-safe:animate-spin" />
      {{ typeof refreshing === "number" ? `Refreshing PR #${refreshing}…` : "Refreshing PRs…" }}
    </span>
  </Teleport>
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
      <aside ref="queue" tabindex="-1" class="queue workspace-scroll" aria-label="Pull request queue" :inert="!workspace.queueVisible">
        <header class="queue-head">
          <h1>Pull requests</h1>
          <div class="repo-tools">
            <RepositoryPicker :model-value="repository" :repositories="workspace.repositories" @update:model-value="workspace.selectRepository" />
            <Button as-child size="icon-sm" variant="ghost"
              ><RouterLink
                to="/setup"
                aria-label="Connect repository"
                title="Connect repository"
                ><Plus /></RouterLink
              ></Button
            >
            <RemoveRepositoryButton :url="repository" />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Refresh all pull requests"
              title="Refresh all pull requests"
              :disabled="!pullQueue || refreshing !== undefined"
              @click="pullQueue?.refresh()"
              ><RefreshCw :class="{ 'motion-safe:animate-spin': refreshing === 'all' }" /></Button
            >
          </div>
          <PullQueueFilters v-if="pullQueue" :items="items" :tags="pullQueue.tags.value"
            :matches="filteredItems.length" @change="pullQueue.setTags" />
        </header>
        <p v-if="workspace.layoutNotice" class="notice" role="status">{{ workspace.layoutNotice }}</p>
        <p v-if="workspace.repositoryNotice" class="notice" role="alert">{{ workspace.repositoryNotice }}</p>
        <p v-if="session.status?.mode === 'signed-out'" class="notice">
          Sign in again to read your saved repositories.
          <RouterLink :to="{ path: '/setup', query: { repository } }"
            >Sign in</RouterLink
          >
        </p>
        <template v-else>
          <ReviewProgress v-if="refreshing === 'all' && !items.length" aria-hidden="true"
            class="flex-1 justify-center" label="Loading pull requests…" />
          <div v-else-if="pullQueue?.notice.value" class="notice refresh-result flex items-center justify-between gap-2">
            <p role="status"><template v-if="pullQueue.notice.value.number">PR <RepositoryLink :repository="repository" :reference="pullQueue.notice.value.number" />: </template>{{ pullQueue.notice.value.text }}</p>
            <Button type="button" size="icon-xs" variant="ghost" aria-label="Dismiss refresh result"
              title="Dismiss refresh result" @click="pullQueue.dismissNotice()"><X aria-hidden="true" /></Button>
          </div>
          <div v-if="queueError" class="notice" role="alert">
            {{ queueError.message }}
            <RouterLink v-if="queueError.reconnect && session.status?.mode === 'github'" :to="{ query: { preferences: 'accounts' } }">Open account preferences</RouterLink>
            <RouterLink v-if="queueError.reconnect" :to="{ path: '/setup', query: { repository } }"
              >Reconnect repository</RouterLink
            >
            <Button v-else size="sm" variant="outline" @click="pullQueue?.refresh(queueError.number)">Retry refresh</Button>
          </div>
          <template v-if="pullQueue">
            <p v-if="!pageItems.length && !queueError && (refreshing === undefined || refreshing === 'poll')" class="notice">
              {{ items.length ? "No pull requests match these filters." : "No open pull requests." }}
            </p>
            <ul v-if="pageItems.length" class="pull-list workspace-scroll">
              <PullQueueRow v-for="{ pr, assessment } in pageItems" :key="pr.number" :pr="pr" :assessment="assessment" :repository="repository"
                :selected="selected?.number === pr.number" :state="pullReviews?.states.get(pr.number)"
                :change="pullQueue.badges.value.get(pr.number)" :refreshing="refreshing === pr.number" :refresh-disabled="refreshing !== undefined"
                :item-activity="commitsByPull.get(pr.number)?.count ? 'Reviewing commit' : fileReviews?.pullNumber === pr.number && fileActivity ? 'Reviewing files' : undefined"
                :remaining-commits="commitsByPull.get(pr.number)?.remaining"
                @open="openPull(pr)" @refresh="pullQueue.refresh(pr.number)" @review="pullReviews?.review(pr.number)" @cancel="cancelReview(pr.number)" />
            </ul>
            <div v-if="pageCount > 1" class="pagination">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous page"
                :disabled="page === 1"
                @click="goToPage(page - 1)"
                ><ChevronLeft /></Button
              >
              <span>Page {{ page }}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Next page"
                :disabled="page >= pageCount"
                @click="goToPage(page + 1)"
                ><ChevronRight /></Button
              >
            </div>
          </template>
        </template>
      </aside>
    </ResizablePanel>
    <div v-if="!workspace.narrow" class="queue-edge" :class="{ 'is-collapsed': workspace.queueCollapsed }">
      <Button type="button" size="icon-sm" variant="ghost" aria-controls="review-queue"
        :aria-expanded="workspace.queueVisible" :aria-label="workspace.queueVisible ? 'Hide PR queue' : 'Show PR queue'"
        :title="workspace.queueVisible ? 'Hide PR queue' : 'Show PR queue'"
        @click="workspace.queueVisible = !workspace.queueVisible">
        <PanelLeftClose v-if="workspace.queueVisible" /><PanelLeftOpen v-else />
      </Button>
    </div>
    <ResizableHandle
      v-show="!workspace.narrow"
      :disabled="workspace.narrow"
      with-handle
      class="workspace-grip"
      title="Resize PR queue"
      aria-label="Resize PR queue"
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
        aria-label="Pull request details"
      >
        <template v-if="selected">
          <Button v-if="workspace.narrow" size="sm" variant="ghost" @click="returnToQueue"
            ><ArrowLeft /> Pull requests</Button
          >
          <header class="pr-heading">
            <div class="crumb">
              <GitPullRequest aria-hidden="true" />
              <a :href="repo.url" target="_blank" rel="noopener noreferrer" class="text-primary underline underline-offset-2">{{ repo.label }}</a>
              <span aria-hidden="true">/</span>
              <RepositoryLink class="shrink-0" :repository="repository" :reference="selected.number" />
            </div>
            <h2 class="min-w-0 wrap-anywhere">{{ details?.title ?? selected.title }}</h2>
            <p class="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
              <UserRound class="size-4 shrink-0" aria-hidden="true" />
              <span class="sr-only">Author:</span>
              <span class="font-medium text-foreground wrap-anywhere">{{ selected.author }}</span>
            </p>
            <p class="branches">
              <GitBranch aria-hidden="true" /><span class="sr-only">From branch</span>
              <code>{{ selected.source }}</code>
              <ArrowRight aria-hidden="true" /><span class="sr-only">to branch</span>
              <code>{{ selected.target }}</code>
              <span class="ml-auto inline-flex flex-wrap justify-end gap-1 empty:hidden">
                <PullStatusBadges :pr="selectedQueueItem ?? selected" :has-comments="hasComments === true">
                  <small v-if="hasComments === null" class="text-muted-foreground" title="Open the PR on the repository website to check.">Comments unavailable</small>
                  <Badge v-if="approvedByMe" as="span" variant="secondary">Approved by you</Badge>
                  <small v-else-if="details && approvedByMe === undefined" class="text-muted-foreground" title="Hodges couldn't confirm your repository account's approval.">Your approval unavailable</small>
                </PullStatusBadges>
              </span>
            </p>
          </header>
          <div v-if="detailError" class="notice">
            <p role="alert">{{ detailError }}</p>
            <Button size="sm" variant="outline" @click="retryDetails()"
              >Retry loading PR details</Button
            >
          </div>
          <p v-else-if="!details" class="notice">
            <ReviewProgress label="Loading pull request details…" />
          </p>
          <Tabs v-else v-model="tab" class="review-tabs">
            <div class="flex w-full items-center gap-1 rounded-lg bg-muted p-0.75 pr-2">
              <TabsList aria-label="Pull request sections" class="section-tabs h-auto min-w-0 items-stretch p-0">
                <TabsTrigger value="overview">
                  <ReviewProgress v-if="selectedReview?.phase === 'running'" compact label="Generating PR overview…" /><Layers v-else /> Overview
                  <RiskPill v-if="selectedReview?.report" class="tab-risk" :level="selectedReview.report.level" title="Last completed PR review" />
                </TabsTrigger>
                <TabsTrigger value="files">
                  <ReviewProgress v-if="fileActivity || awaitingFileResults" compact :preparing="awaitingFileResults" :queued="fileActivity?.phase === 'queued' && !awaitingFileResults" :label="!awaitingFileResults ? fileActivity?.label : undefined" :count="selectedReview?.fileCount" /><FileDiff v-else /> Files
                  <Badge as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">
                    <template v-if="selectedReview?.fileCount">{{ selectedReview.fileCount.checked }}/{{ selectedReview.fileCount.total }}</template>
                    <template v-else>{{ details.files.items.length }}{{ details.files.truncated ? "+" : "" }}</template>
                  </Badge>
                  <RiskPill v-if="fileRisk" class="tab-risk" :level="fileRisk" title="Highest risk among reviewed files" />
                </TabsTrigger>
                <TabsTrigger value="commits">
                  <ReviewProgress v-if="commitReviews?.count" compact unit="Commits" :count="commitReviews.count" /><GitCommitHorizontal v-else /> Commits
                  <Badge as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">
                    <template v-if="commitReviews?.count">{{ commitReviews.count.checked }}/{{ commitReviews.count.total }}</template>
                    <template v-else>{{ details.commits.items.length }}{{ details.commits.truncated ? "+" : "" }}</template>
                  </Badge>
                  <RiskPill v-if="commitRisk" class="tab-risk" :level="commitRisk" title="Latest review of the current head commit" />
                </TabsTrigger>
              </TabsList>
              <Button type="button" size="xs" variant="outline" class="ml-auto border-input text-primary"
                aria-controls="review-chat-panel" aria-label="Current conversations" title="Current conversations" @click="openChat()">
                <MessagesSquare aria-hidden="true" /><span class="hidden @min-[40rem]:inline">Conversations</span>
              </Button>
            </div>
            <TabsContent value="overview" class="section-body">
              <ReportCard :key="selected.number" class="mb-3"
                :repository="repository" :outdated-head="selectedReview?.outdatedHead" :head-commit="details.headCommit"
                :report="selectedReview?.report" :busy="!!selectedReview?.phase"
                :reviewing-pr="selectedReview?.phase === 'running'"
                :count="selectedReview?.fileCount"
                :waiting="selectedReview?.phase === 'queued'" :preparing="awaitingFileResults && !selectedReview?.fileCount" :error="selectedReview?.error"
                @chat="openChat" @summarise="pullReviews?.review(selected.number)" @cancel="cancelReview(selected.number)"
              >
                <hr v-if="selectedReview?.report" class="border-border">
                <PullReviewSummary :counts="reviewCounts" :truncated="details.files.truncated" />
              </ReportCard>
              <div class="flex flex-wrap items-center gap-2">
                <h3>Description</h3>
                <span v-if="details.description.trim()" aria-live="polite">
                  <ReviewProgress v-if="descriptionStatus === 'Checking'" label="Checking the PR title and description…" />
                  <small v-else-if="descriptionStatus === 'Timed out' || descriptionStatus === 'Unavailable'" class="muted">
                    {{ descriptionStatus === "Timed out" ? "The title and description check timed out." : "The title and description check failed." }} Choose Review again to retry.
                  </small>
                  <small v-else-if="descriptionStatus === 'Not checked'" class="muted">
                    {{ missingDescriptionReason(selectedReview, details.descriptionKey) }}
                  </small>
                  <Badge v-else-if="descriptionStatus" as="span" variant="secondary" class="risk-label"
                    :data-level="descriptionBadges[descriptionStatus].level"
                    :title="descriptionBadges[descriptionStatus].meaning">
                    <span class="sr-only">Title and description: </span>{{ descriptionStatus === "Good description" ? "Good" : descriptionStatus }}
                  </Badge>
                </span>
              </div>
              <MarkdownText v-if="details.description.trim()" :text="details.description" />
              <p v-else class="muted">No description provided.</p>
            </TabsContent>
            <TabsContent value="commits" class="section-body">
              <CommitList v-if="commitReviews" v-model:selected="selectedCommit" :repository="repository"
                :commits="details.commits.items" :reviews="commitReviews" :reviewing-pr="!!selectedReview?.phase && selectedReview.phase !== 'description'" @chat="openChat" />
              <p v-else-if="!details.commits.truncated">No commits.</p>
              <p v-if="details.commits.truncated" class="notice">
                Some commits are not shown here. Open the PR on {{ repo.provider === "github" ? "GitHub" : "Azure DevOps" }} for the full list.
              </p>
            </TabsContent>
            <TabsContent value="files" class="section-body">
              <ChangedFiles
                v-if="fileReviews"
                :pull-url="pullRequestUrl(repository, selected.number)"
                v-model:selected="selectedFile"
                :reviews="fileReviews"
                :files="details.files.items"
                :ranked-groups="rankedGroups"
                :host-files="selectedReview?.files"
                :preparing="awaitingFileResults || selectedReview?.phase === 'queued'"
                :revision="details.revision"
                @chat="openChat"
                @explain="openChat(undefined, $event)"
                @cancel-pr="pullReviews?.cancel(selected.number)"
                @refresh="refreshDetails"
              />
              <p v-else-if="!details.files.truncated">No changed files.</p>
              <p v-if="details.files.truncated" class="notice">
                Some files are not shown here. Open the PR on {{ repo.provider === "github" ? "GitHub" : "Azure DevOps" }} for the full list.
              </p>
            </TabsContent>
          </Tabs>
        </template>
        <div v-else class="empty-pane">
          <span class="empty-mark"><GitPullRequest /></span>
          <p class="eyebrow">Review workspace</p>
          <h2>Select a pull request</h2>
          <p>
            Choose a pull request from the queue to explore its description, commits
            and changed files.
          </p>
        </div>
      </section>
      </ResizablePanel>
      <ResizableHandle v-show="chatTarget" :disabled="!chatTarget" with-handle class="workspace-grip"
        title="Drag to resize chat" aria-label="Resize chat" />
      <ResizablePanel v-if="selected && chatTarget" id="review-conversation" :order="2" :default-size="stackedChat ? 48 : 36" :min-size="30" :max-size="60">
          <ReviewChatPanel :target="chatTarget" :repository="repository" :pull-number="selected.number" :revision="details?.revision" :current-ids="currentChatIds" :note-discussion="fileReviews?.noteDiscussion" @close="restoreChatFocus" />
      </ResizablePanel>
      </ResizablePanelGroup>
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
