<script setup lang="ts">
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Layers,
  Plus,
  RefreshCw,
} from "@lucide/vue";
import { useMediaQuery } from "@vueuse/core";
import type { ReviewedPullDetails } from "@workspace/core/contracts";
import {
  type PullPage,
  type PullSummary,
  parseRepository,
  pullRequestUrl,
} from "@workspace/core/repositories";
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, toRef, watch } from "vue";
import { RouterLink } from "vue-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApiClient } from "../api/injection";
import ChangedFiles from "../components/ChangedFiles.vue";
import MarkdownText from "../components/MarkdownText";
import PullQueueRow from "../components/PullQueueRow.vue";
import RemoveRepositoryButton from "../components/RemoveRepositoryButton.vue";
import ReportCard from "../components/ReportCard.vue";
import RepositoryPicker from "../components/RepositoryPicker.vue";
import ReviewProgress from "../components/ReviewProgress.vue";
import { createFileReviews } from "../review/file-reviews";
import { createPullReviews } from "../review/pull-reviews";
import { usePreferences } from "../stores/preferences";
import { useSession } from "../stores/session";
import { queueWidth, useWorkspace } from "../stores/workspace";

const api = useApiClient();
const workspace = useWorkspace();
const initialQueueWidth = workspace.readQueueWidth();
const session = useSession();
const preferences = usePreferences();
const repository = ref(workspace.repositories[0]);
watch(() => workspace.repositories, (urls) => {
  if (urls.length && !urls.includes(repository.value)) repository.value = urls[0];
});
const page = ref(1);
const refresh = ref(0);
const result = ref<PullPage>();
const selected = toRef(workspace, "selectedPull");
onBeforeUnmount(() => { selected.value = undefined; });
const detailPane = ref<HTMLElement>();
const narrow = useMediaQuery("(max-width: 760px)");
const showQueue = ref(true);
const tab = ref("overview");
const queue = ref<HTMLElement>();
const queuePanel = ref<{ resize(size: number): void; getSize(): number }>();
let drag: { id: number; origin: number; size: number; width: number } | undefined;
function startResize(event: PointerEvent) {
  if (drag || !event.isPrimary || event.button !== 0 || !queuePanel.value) return;
  const handle = event.currentTarget as HTMLElement;
  const width = (handle.parentElement?.clientWidth ?? 0) - handle.offsetWidth;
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
  selected.value = undefined;
  showQueue.value = true;
  await nextTick();
  row?.focus();
}
function openPull(pr: PullSummary) {
  if (selected.value?.number === pr.number) retryDetails.value++;
  selected.value = pr;
  showQueue.value = false;
  if (narrow.value) requestAnimationFrame(() => detailPane.value?.focus());
}
const loading = ref(false);
const error = ref("");
const details = ref<ReviewedPullDetails>();
const fileReviews = shallowRef<ReturnType<typeof createFileReviews>>();
const selectedFile = ref<string>();
const refreshSynthesis = ref(0);
watch(details, (data, _, onCleanup) => {
  fileReviews.value = undefined;
  selectedFile.value = undefined;
  if (!data?.files.items.length || !selected.value) return;
  const reviews = createFileReviews(
    api,
    repository.value,
    selected.value.number,
    data.cached?.files ?? [],
    report => {
      session.reviewModel = report.model;
      const number = selected.value?.number;
      const state = number !== undefined && pullReviews.value?.states.get(number);
      if (number !== undefined && state && (state.report || state.level)) {
        pullReviews.value?.update(number, { report: undefined, level: undefined });
        if (!state.phase) refreshSynthesis.value++;
      }
    },
    preferences.reviewModel,
    preferences.reviewLength,
    () => ({ concurrency: preferences.concurrentReviews }),
  );
  for (const event of pullReviews.value?.states.get(selected.value.number)?.files?.values() ?? []) {
    if (event.kind === "file-done" && event.revision === data.revision) reviews.completed.set(event.file.path, event.file);
  }
  fileReviews.value = reviews;
  onCleanup(reviews.dispose);
});
const detailError = ref("");
const retryDetails = ref(0);
const account = computed(() => JSON.stringify([session.status?.mode, session.status?.login, session.status?.provider, session.status?.model]));
const pullReviews = shallowRef<ReturnType<typeof createPullReviews>>();
watch([repository, () => preferences.reviewModel, () => preferences.reviewLength, account], ([url, model, length], _, onCleanup) => {
  const reviews = createPullReviews(api, url, model, (result, number) => {
    session.reviewModel = result.model;
    if (selected.value?.number !== number || details.value?.revision !== result.revision) return;
    for (const file of result.fileReviews ?? []) fileReviews.value?.completed.set(file.path, file);
  }, length, number => ({
    concurrency: preferences.concurrentReviews,
    snapshot: selected.value?.number === number ? details.value?.snapshot : undefined,
  }), (number, event) => {
    if (selected.value?.number !== number || details.value?.revision !== event.revision) return;
    if (event.kind === "file-done") {
      fileReviews.value?.completed.set(event.file.path, event.file);
      fileReviews.value?.states.delete(event.file.path);
    } else if (event.kind === "file-error")
      fileReviews.value?.states.set(event.path, {kind:"error", message:event.message});
    else if (event.kind === "file-unavailable")
      fileReviews.value?.states.set(event.path, {kind:"unavailable"});
  });
  pullReviews.value = reviews;
  onCleanup(reviews.dispose);
}, { immediate: true });
const selectedReview = computed(() => selected.value && pullReviews.value?.states.get(selected.value.number));
const fileActivity = computed(() => fileReviews.value?.activity.value);
const awaitingFileResults = computed(() => selectedReview.value?.phase === "files");
watch(
  repository,
  () => {
    page.value = 1;
  },
  { flush: "sync" },
);
watch(
  [repository, page, refresh, account, pullReviews],
  async ([url, index, reload, identity, reviews], [oldUrl, oldPage, oldReload, oldIdentity], onCleanup) => {
    let current = true;
    onCleanup(() => {
      current = false;
    });
    result.value = undefined;
    if (url !== oldUrl || index !== oldPage || reload !== oldReload || identity !== oldIdentity) {
      selected.value = undefined;
      showQueue.value = true;
    }
    reviews?.loadPage();
    error.value = "";
    loading.value = session.status?.mode !== "signed-out";
    if (!loading.value || !reviews) return;
    try {
      const data = await api.listPullRequests(url, index, preferences.reviewModel, preferences.reviewLength);
      if (current) {
        for (const pr of data.items) {
          if (!reviews.states.has(pr.number)) reviews.update(pr.number, { level: pr.reviewLevel });
        }
        result.value = data;
      }
    } catch (cause) {
      if (current)
        error.value =
          cause instanceof Error
            ? cause.message
            : "Could not load pull requests.";
    } finally {
      if (current) loading.value = false;
    }
  },
  { immediate: true },
);
watch([repository, selected, retryDetails, pullReviews], async ([url, pr, retry, reviews], [oldUrl, oldPr, oldRetry], onCleanup) => {
  if (url !== oldUrl || pr !== oldPr || retry !== oldRetry) {
    tab.value = "overview";
    detailPane.value?.scrollTo(0, 0);
  }
  let current = true;
  onCleanup(() => {
    current = false;
  });
  details.value = undefined;
  detailError.value = "";
  if (!pr || !reviews) return;
  const previous = reviews.states.get(pr.number)?.report;
  try {
    const data = await api.getPullDetails(url, pr.number, preferences.reviewModel, preferences.reviewLength);
    if (current) {
      details.value = data;
      if (reviews.states.get(pr.number)?.report === previous) {
        const report = data.cached?.pull;
        reviews.update(pr.number, { report, level: report?.level });
      }
      const cachedModel = data.cached?.pull?.model ?? data.cached?.files[0]?.report.model;
      if (cachedModel) session.reviewModel = cachedModel;
    }
  } catch (cause) {
    if (current)
      detailError.value =
        cause instanceof Error
          ? cause.message
          : "Could not load pull request details.";
  }
});
watch([details, () => preferences.autoSummarise, refreshSynthesis], ([data, enabled], _, onCleanup) => {
  const number = selected.value?.number;
  const reviews = pullReviews.value;
  if (!data || !enabled || number === undefined || !reviews) return;
  const state = reviews.states.get(number);
  if (state?.report || state?.phase) return;
  const request = new AbortController();
  onCleanup(() => reviews.cancel(number, request));
  void reviews.review(number, request);
});
</script>

<template>
  <ResizablePanelGroup
    direction="horizontal"
    class="workspace"
    :data-queue="showQueue ? 'open' : 'closed'"
  >
    <ResizablePanel
      ref="queuePanel"
      id="review-queue"
      class="queue-panel"
      :default-size="initialQueueWidth"
      :min-size="queueWidth.min"
      :max-size="queueWidth.max"
      @resize="(width, previous) => previous !== undefined && workspace.saveQueueWidth(width)"
    >
      <aside ref="queue" class="queue" aria-label="Pull request queue">
        <header class="queue-head">
          <p class="eyebrow">Workspace</p>
          <h1>Pull requests</h1>
          <div class="repo-tools">
            <RepositoryPicker v-model="repository" :repositories="workspace.repositories" />
            <Button as-child size="icon-sm" variant="ghost"
              ><RouterLink
                to="/setup"
                aria-label="Add repository"
                title="Add repository"
                ><Plus /></RouterLink
              ></Button
            >
            <RemoveRepositoryButton :url="repository" />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Refresh pull requests"
              title="Refresh pull requests"
              :disabled="loading || session.status?.mode === 'signed-out'"
              @click="refresh++"
              ><RefreshCw :class="{ 'animate-spin': loading }" /></Button
            >
          </div>
        </header>
        <p v-if="workspace.layoutNotice" class="notice" role="status">{{ workspace.layoutNotice }}</p>
        <p v-if="session.status?.mode === 'signed-out'" class="notice">
          Sign in again to read your saved repositories.
          <RouterLink :to="{ path: '/setup', query: { repository } }"
            >Reconnect</RouterLink
          >
        </p>
        <template v-else>
          <p v-if="loading" class="notice" role="status">
            Loading open pull requests…
          </p>
          <div v-else-if="error" class="notice" role="alert">
            {{ error }}
            <RouterLink :to="{ path: '/setup', query: { repository } }"
              >Reconnect repository</RouterLink
            >
          </div>
          <template v-else-if="result">
            <p v-if="!result.items.length" class="notice">
              No open pull requests on this page.
            </p>
            <ul v-else class="pull-list">
              <PullQueueRow v-for="pr in result.items" :key="pr.number" :pr="pr"
                :selected="selected?.number === pr.number" :state="pullReviews?.states.get(pr.number)"
                :file-activity="selected?.number === pr.number ? fileActivity : undefined"
                @open="openPull(pr)" @review="pullReviews?.review(pr.number)" @cancel="pullReviews?.cancel(pr.number)" />
            </ul>
            <div v-if="result.more || page > 1" class="pagination">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Previous page"
                :disabled="page === 1"
                @click="page--"
                ><ChevronLeft /></Button
              >
              <span>Page {{ page }}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Next page"
                :disabled="!result.more"
                @click="page++"
                ><ChevronRight /></Button
              >
            </div>
          </template>
        </template>
      </aside>
    </ResizablePanel>
    <ResizableHandle
      v-show="!narrow"
      with-handle
      class="workspace-grip"
      title="Drag to resize the review queue"
      aria-label="Resize the pull request queue"
      @pointerdown="startResize"
      @pointermove="moveResize"
      @lostpointercapture="drag = undefined"
    />
    <ResizablePanel id="review-detail" class="detail-panel" :default-size="100 - initialQueueWidth">
      <section
        ref="detailPane"
        tabindex="-1"
        class="detail-pane"
        aria-label="Pull request details"
      >
        <template v-if="selected && (!narrow || !showQueue)">
          <Button v-if="narrow" size="sm" variant="ghost" @click="returnToQueue"
            ><ArrowLeft /> Pull requests</Button
          >
          <header class="pr-heading">
            <div class="crumb">
              <GitPullRequest aria-hidden="true" />
              {{ parseRepository(repository).label }} <span>/</span> #{{
                selected.number
              }}
            </div>
            <h2>{{ selected.title }}</h2>
            <div class="metadata">
              <span>Opened by <strong>{{ selected.author }}</strong></span>
              <span class="branches"
                ><GitBranch aria-hidden="true" /><code>{{
                  selected.source
                }}</code><ArrowRight aria-hidden="true" /><code>{{
                  selected.target
                }}</code></span
              >
              <a
                :href="pullRequestUrl(repository, selected.number)"
                target="_blank"
                rel="noopener noreferrer"
                >View on
                {{
                  parseRepository(repository).provider === "github"
                    ? "GitHub"
                    : "Azure DevOps"
                }}
                <ExternalLink aria-hidden="true" /></a
              >
            </div>
          </header>
          <ReportCard
            v-if="details"
            :report="selectedReview?.report" :busy="!!selectedReview?.phase"
            :waiting="selectedReview?.phase === 'queued'" :preparing="selectedReview?.phase === 'files'" :error="selectedReview?.error"
            @summarise="pullReviews?.review(selected.number)" @cancel="pullReviews?.cancel(selected.number)"
          />
          <div v-if="detailError" class="notice">
            <p role="alert">{{ detailError }}</p>
            <Button size="sm" variant="outline" @click="retryDetails++"
              >Retry details</Button
            >
          </div>
          <p v-else-if="!details" class="notice" role="status">
            Loading pull request details…
          </p>
          <Tabs v-else v-model="tab" class="review-tabs">
            <TabsList aria-label="Pull request sections">
              <TabsTrigger value="overview"><Layers /> Overview</TabsTrigger>
              <TabsTrigger value="files"
                ><ReviewProgress v-if="fileActivity || awaitingFileResults" compact :preparing="!!fileActivity" :queued="fileActivity === 'queued' && !awaitingFileResults" /><FileDiff v-else /> Files
                <Badge variant="secondary"
                  >{{ details.files.items.length }}{{
                    details.files.truncated ? "+" : ""
                  }}</Badge
                ></TabsTrigger
              >
              <TabsTrigger value="commits"
                ><GitCommitHorizontal /> Commits
                <Badge variant="secondary"
                  >{{ details.commits.items.length }}{{
                    details.commits.truncated ? "+" : ""
                  }}</Badge
                ></TabsTrigger
              >
            </TabsList>
            <TabsContent value="overview" class="section-body">
              <h3>Description</h3>
              <MarkdownText v-if="details.description.trim()" :text="details.description" />
              <p v-else class="muted">No description provided.</p>
            </TabsContent>
            <TabsContent value="commits" class="section-body">
              <ul v-if="details.commits.items.length" class="commit-list">
                <li v-for="commit in details.commits.items" :key="commit.id">
                  <GitCommitHorizontal aria-hidden="true" /><code
                    :title="commit.id"
                    >{{
                      commit.id.slice(0, 8)
                    }}</code
                  > {{ commit.message }}
                </li>
              </ul>
              <p v-else-if="!details.commits.truncated">No commits.</p>
              <p v-if="details.commits.truncated" class="notice">
                Only part of the commit list is shown. Open the pull request on
                the provider for the full list.
              </p>
            </TabsContent>
            <TabsContent value="files" class="section-body">
              <ChangedFiles
                v-if="fileReviews"
                v-model:selected="selectedFile"
                :reviews="fileReviews"
                :files="details.files.items"
                :host-files="selectedReview?.files"
                :preparing="awaitingFileResults"
                :revision="details.revision"
                @cancel-pr="pullReviews?.cancel(selected.number)"
              />
              <p v-else-if="!details.files.truncated">No changed files.</p>
              <p v-if="details.files.truncated" class="notice">
                Only part of the file list is shown. Open the pull request on
                the provider for the full list.
              </p>
            </TabsContent>
          </Tabs>
        </template>
        <div v-else class="empty-pane">
          <span class="empty-mark"><GitPullRequest /></span>
          <p class="eyebrow">Review workspace</p>
          <h2>Select a pull request</h2>
          <p>
            Choose a review from the queue to explore its description, commits
            and changed files.
          </p>
        </div>
      </section>
    </ResizablePanel>
  </ResizablePanelGroup>
</template>
