<script setup lang="ts">
import { ArrowLeft, FileText, GitPullRequest, MessageSquare, TriangleAlert, UserRound } from "@lucide/vue";
import type { CommitFileList, LineChatSelection } from "@workspace/core/contracts";
import { parseRepository, pullRequestUrl } from "@workspace/core/repositories";
import { computed, onScopeDispose, ref, shallowReactive, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { useApiClient } from "../api/injection";
import CopyButton from "../content/CopyButton.vue";
import MarkdownText from "../content/MarkdownText";
import PullMarkdown from "../content/PullMarkdown.vue";
import { providePullImages } from "../content/pull-image-context";
import { useCommentRead } from "../diff/provider-comments";
import UserComments from "../diff/UserComments.vue";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { repositoryProviders, useRequestTerms } from "../repository/provider-presentation";
import RepositoryError from "../repository/RepositoryError.vue";
import RepositoryLink from "../repository/RepositoryLink.vue";
import CommitList from "../review/commits/CommitList.vue";
import ChangedFiles from "../review/files/ChangedFiles.vue";
import FileRiskFilter from "../review/files/FileRiskFilter.vue";
import { nearbyPreviews, summariseFileReviews } from "../review/files/file-list";
import { useVisibleFileList } from "../review/files/visible-file-list";
import { pullActivity, reviewActivityLabel } from "../review/overview/activity-label";
import DescriptionStatusPill from "../review/overview/DescriptionStatusPill.vue";
import OverviewElapsed from "../review/overview/OverviewElapsed.vue";
import PullReviewSummary from "../review/overview/PullReviewSummary.vue";
import { currentDescriptionCheck, currentDescriptionStatus, descriptionProgressLabel, missingDescriptionReason, reviewableDescriptionKey } from "../review/overview/pull-reviews";
import { useOverviewSourceNavigation } from "../review/overview/source-navigation";
import ApprovalPill from "../review/queue/ApprovalPill.vue";
import PullStatusBadges from "../review/queue/PullStatusBadges.vue";
import PullTimestamp from "../review/queue/PullTimestamp";
import { queueAssessment } from "../review/queue/queue-assessments";
import ReportCard from "../review/reports/ReportCard.vue";
import ReviewActionButton from "../review/reports/ReviewActionButton.vue";
import ReviewProgress from "../review/reports/ReviewProgress.vue";
import type { PullWorkspaceController } from "./pull-workspace";
import ReviewHeading from "./ReviewHeading.vue";
import ReviewToolbar from "./ReviewToolbar.vue";
import { useWorkspace } from "./workspace";

const props = defineProps<{ controller: PullWorkspaceController; chatOpen: boolean }>();
const emit = defineEmits<{ chat: [id?: string, lines?: LineChatSelection]; toggleChat: []; back: [] }>();
const tab = defineModel<string>("tab", { required: true });
function openChat(id?: string, lines?: LineChatSelection) {
  emit("chat", id, lines);
}
const workspace = useWorkspace();
const profile = useWorkspaceProfile();
const { repository, selected, selectedFile, details, description, detailError, openingBadges, pullQueue, pullReviews, fileReviews, commitReviews, cancelReview, refreshDetails, retryDetails, collapsedFileGroups } = props.controller;
const repo = parseRepository(repository);
const terms = useRequestTerms();
const refreshError = computed(() => {
  const error = pullQueue.value?.error.value;
  return error && (!selected.value || error.number === selected.value.number) ? error : undefined;
});
const readError = computed(() => detailError.value || refreshError.value?.message);
function retryList() {
  void pullQueue.value?.refresh(refreshError.value?.number);
  if (workspace.narrow) emit("back");
}
const providerName = repositoryProviders[repo.provider].name;
const selectedReview = computed(() => selected.value && pullReviews.value?.states.get(selected.value.number));
const selectedQueueItem = computed(() => pullQueue.value?.items.value.find(pr => pr.number === selected.value?.number));
const checkingDescription = computed(() => selectedReview.value?.phase === "description");
const overviewBusy = computed(() => !!selectedReview.value?.phase && !checkingDescription.value);
const overviewResult = computed(() => overviewBusy.value ? undefined : selectedReview.value);
const savedOverview = computed(() => !details.value && !detailError.value && !overviewBusy.value ? description.value?.savedOverview : undefined);
const overviewTabRating = computed(() => details.value ? selectedReview.value?.report?.level : !overviewBusy.value ? openingBadges.value?.reviewLevel ?? savedOverview.value?.level : undefined);
const loadingOverview = computed(() => !details.value && !detailError.value && !selectedReview.value?.phase);
const checkKey = computed(() => reviewableDescriptionKey(selectedReview.value, details.value?.descriptionKey));
const reviewCounts = computed(() => summariseFileReviews(details.value?.files.items ?? [], fileReviews.value?.completed, details.value?.headCommit));
const overviewCounts = computed(() => {
  if (details.value) return overviewResult.value?.report ? reviewCounts.value : undefined;
  const coverage = savedOverview.value?.coverage;
  if (coverage?.breakdown) return { ...coverage.breakdown, eligible: coverage.listed, reviewed: coverage.reviewed };
});
const hasDescription = computed(() => !!description.value?.description.trim());
const cachedImageChecks = providePullImages(repository, () => selected.value?.number);
const descriptionStatus = computed(() => details.value
  ? hasDescription.value ? currentDescriptionStatus(selectedReview.value, details.value.descriptionKey) : undefined
  : !selectedReview.value?.phase ? openingBadges.value?.descriptionStatus : undefined);
const descriptionProgress = computed(() => hasDescription.value ? descriptionProgressLabel(selectedReview.value, details.value?.descriptionKey, terms.short) : undefined);
const changedFileCount = computed(() => details.value ? { count: details.value.files.items.length, truncated: details.value.files.truncated } : openingBadges.value?.changedFiles);
const fileTabCount = computed(() => {
  const progress = selectedReview.value?.phase === "files" && selectedReview.value.fileCount;
  if (progress) return `${progress.checked}/${progress.total}`;
  const files = changedFileCount.value;
  return files && `${files.count}${files.truncated ? "+" : ""}`;
});
const fileTabRating = computed(() => details.value ? reviewCounts.value.highest : !overviewBusy.value ? openingBadges.value?.fileReviewLevel : undefined);
const verdictReason = computed(() => {
  if (!hasDescription.value) return;
  const check = currentDescriptionCheck(selectedReview.value, details.value?.descriptionKey);
  if (check?.explanation) return check.explanation.reason;
  if (check?.verdict === "Misleading" || check?.verdict === "Incorrect") return check.note;
});
const descriptionCheckMessage = computed(() => {
  if (descriptionStatus.value === "Timed out") return "The title and description check timed out.";
  if (descriptionStatus.value === "Unavailable") return "The title and description check failed.";
  if (details.value && descriptionStatus.value === "Not checked") return missingDescriptionReason(selectedReview.value, details.value.descriptionKey, terms.short);
  if (details.value && hasDescription.value && !descriptionStatus.value) return "Hodges checks the title and description against the reviewed files before writing the overview.";
});
const fileActivity = computed(() => fileReviews.value?.activity.value);
const reviewActivity = computed(() => reviewActivityLabel(
  selectedReview.value, fileActivity.value?.phase, commitReviews.value?.phase, terms.short,
));
const awaitingFileResults = computed(() => selectedReview.value?.phase === "files");
const commitRisk = computed(() => details.value ? commitReviews.value?.current.report?.level : openingBadges.value?.commitReviewLevel);
const commitCount = computed(() => details.value ? { count: details.value.commits.items.length, truncated: details.value.commits.truncated } : openingBadges.value?.commitCount);
const outdatedHead = computed(() => selected.value && queueAssessment(selectedQueueItem.value ?? selected.value, selectedReview.value, !!details.value).outdatedHead);
const feedback = computed(() => selectedQueueItem.value ?? details.value ?? selected.value);
const comments = computed(() => selectedQueueItem.value?.hasComments === undefined
  ? details.value ?? selected.value : selectedQueueItem.value);
const api = useApiClient();
const discussionNumber = computed(() => profile.ready && profile.settings.showInlineComments &&
  comments.value?.hasComments !== false && comments.value?.commentCount !== 0 ? selected.value?.number : undefined);
const discussionVersion = computed(() => details.value?.version ?? selectedQueueItem.value?.version ?? selected.value?.version);
const commentRefresh = computed(() => pullQueue.value?.commentRefresh.value ?? 0);
const { comments: discussion, loading: discussionLoading, error: discussionError, reload: retryDiscussion } = useCommentRead(() => {
  const number = discussionNumber.value;
  if (number !== undefined) return signal => api.getPullComments(repository, number, signal);
}, () => comments.value?.commentCount, () => discussionVersion.value, () => commentRefresh.value);
watch([discussionNumber, discussionVersion, () => comments.value?.commentCount, discussionLoading, discussionError, discussion],
  ([number, version, total, loading, error, rows]) => {
    if (number === undefined || loading) return;
    if (error) pullReviews.value?.update(number, { discussionBadge: undefined });
    else if (version && total !== undefined)
      pullReviews.value?.update(number, { discussionBadge: { version, total, count: rows.length } });
  }, { flush: "post" });
const discussionCount = computed(() => {
  if (!discussionLoading.value) return discussion.value.length;
  const saved = selectedReview.value?.discussionBadge;
  return discussionNumber.value && !detailError.value && saved && saved.version === discussionVersion.value &&
    saved.total === comments.value?.commentCount ? saved.count : discussion.value.length;
});
watch(discussionCount, count => {
  if (!count && tab.value === "comments") tab.value = "overview";
});
const { selection: riskFilter, save: saveRiskFilter, disabled: filterDisabled, error: filterError } = props.controller.fileRiskFilter;
const sourceNavigation = useOverviewSourceNavigation({
  identity: () => selected.value?.number,
  revision: () => details.value?.revision,
  report: () => details.value ? overviewResult.value?.report : savedOverview.value,
  files: () => details.value?.files.items ?? [],
  describe: path => fileReviews.value?.visibleFile(path)?.report.summary,
  tab,
  selected: selectedFile,
});
const shownRiskFilter = computed(() => sourceNavigation.revealAll.value ? "all" : riskFilter.value);
function applyRiskFilter(value: typeof riskFilter.value) {
  sourceNavigation.revealAll.value = false;
  return saveRiskFilter(value);
}
const { matchingGroups, matchCount, visibleFile } = useVisibleFileList(
  () => details.value?.files.items ?? [],
  (...args) => fileReviews.value?.rankFiles(...args) ?? [],
  selectedFile, shownRiskFilter,
);
watch([fileReviews, () => tab.value === "files" ? nearbyPreviews(matchingGroups.value.flatMap(group =>
  collapsedFileGroups.value.includes(group.label) ? [] : group.ranked), visibleFile.value) : []],
  ([reviews, paths]) => reviews?.preload(paths), { flush: "post", immediate: true });
onScopeDispose(() => fileReviews.value?.preload([]));
const selectedCommit = ref<string>();
const commitFileLists = shallowReactive(new Map<string, CommitFileList>());
watch(details, () => {
  commitFileLists.clear();
  selectedCommit.value = undefined;
});
</script>

<template>
  <Teleport defer to="#pr-refresh-status">
    <span v-if="savedOverview && tab === 'overview'">Updating {{ terms.short }} details…</span>
    <span v-if="cachedImageChecks">Checking cached images for updates…</span>
  </Teleport>
  <template v-if="selected">
    <Button v-if="workspace.narrow" size="sm" variant="ghost" @click="emit('back')"
      ><ArrowLeft /> {{ readError ? "Repository list" : `${terms.title}s` }}</Button
    >
    <ReviewHeading :repository="repository" :title="description?.title ?? selected.title" :source="detailError ? undefined : selected.source" :target="selected.target">
      <template #reference><RepositoryLink class="shrink-0" :repository="repository" :reference="selected.number" /></template>
      <template v-if="!detailError" #metadata>
        <p class="flex min-h-6 min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
          <UserRound class="size-4 shrink-0" aria-hidden="true" />
          <span class="sr-only">Author:</span>
          <span class="truncate font-medium text-foreground" :title="selected.author">{{ selected.author }}</span>
          <PullTimestamp :pull="selectedQueueItem ?? selected" class="pr-timestamp ml-auto max-w-[60%] shrink-0 truncate text-right" />
        </p>
      </template>
      <template v-if="!detailError" #flags>
        <PullStatusBadges :pr="selectedQueueItem ?? selected" :has-comments="comments?.hasComments === true" :comment-count="comments?.commentCount" :new-comments="controller.commentUpdates.recent.has(selected.number)">
          <small v-if="comments?.hasComments === null" class="text-muted-foreground" :title="`Open the ${terms.short} on the repository website to check for comments.`">Comment activity unknown</small>
          <ApprovalPill v-if="feedback" show-label :feedback="feedback" />
          <small v-if="details && feedback?.approvalCount !== 0 && feedback?.approvedByMe === undefined" class="text-muted-foreground" title="Hodges couldn't confirm whether your repository account approved this change.">Your approval status unknown</small>
        </PullStatusBadges>
      </template>
    </ReviewHeading>
    <p v-if="discussionError && !readError" role="status" class="notice">{{ terms.short }} discussion unavailable: {{ discussionError }}
      <Button type="button" size="xs" variant="quiet" @click="retryDiscussion">Retry loading comments</Button>
      <a class="text-primary underline" :href="pullRequestUrl(repository, selected.number)" target="_blank" rel="noopener noreferrer">Open {{ terms.short }}</a>
    </p>
    <p v-if="outdatedHead && !detailError" role="status" class="mb-3 flex items-start gap-2 rounded-md border-l-2 border-red-500 bg-red-500/10 px-3 py-2 text-sm">
      <TriangleAlert aria-hidden="true" class="mt-0.5 size-4 shrink-0 text-red-700 dark:text-red-300" />
      <span><strong>Review out of date.</strong>
        The {{ terms.short }} head has changed since the review of <RepositoryLink :repository="repository" :reference="outdatedHead" :length="7" />.<template v-if="details?.headCommit"> Current head: <RepositoryLink :repository="repository" :reference="details.headCommit" :length="7" />.</template>
      </span>
    </p>
    <RepositoryError v-if="readError" :repository="repository" :message="readError"
      @retry="detailError ? retryDetails() : pullQueue?.refresh(refreshError?.number)" />
    <Tabs v-if="details || !detailError" v-model="tab" class="review-tabs">
      <ReviewToolbar :label="`${terms.title} sections`" :subject="terms.short" :overview-rating="overviewTabRating" :file-count="fileTabCount" :file-rating="fileTabRating" :commit-count="commitCount" :commit-rating="commitRisk"
        :chat-open="chatOpen" :chat-available="!!details" :loading="!details && !detailError" :review-busy="!!reviewActivity" :whole-review-busy="!!selectedReview?.files" @toggle-chat="emit('toggleChat')">
        <template v-if="selectedReview?.phase === 'running'" #overview-icon>
          <ReviewProgress compact :label="pullActivity(selectedReview, terms.short)" />
        </template>
        <template v-if="fileActivity || awaitingFileResults" #files-icon>
          <ReviewProgress compact :preparing="awaitingFileResults" :queued="fileActivity?.phase === 'queued' && !awaitingFileResults" :label="!awaitingFileResults ? fileActivity?.label : undefined" :count="selectedReview?.fileCount" />
        </template>
        <template #description>
          <TabsTrigger value="description">
            <ReviewProgress v-if="descriptionProgress" compact :queued="!checkingDescription" :label="descriptionProgress" /><FileText v-else /> Description
            <span v-if="descriptionStatus" class="tab-risk inline-flex"><DescriptionStatusPill :status="descriptionStatus" /></span>
          </TabsTrigger>
        </template>
        <template v-if="commitReviews?.progressLabel" #commits-icon>
          <ReviewProgress compact :queued="commitReviews.phase === 'queued'" :label="commitReviews.progressLabel" />
        </template>
        <template v-if="discussionCount" #comments>
          <TabsTrigger value="comments">
            <MessageSquare aria-hidden="true" /> Comments
            <Badge as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">{{ discussionCount }}</Badge>
          </TabsTrigger>
        </template>
        <template #actions>
          <ReviewActionButton :subject="`whole ${terms.noun}`" :idle-label="overviewTabRating || outdatedHead || selectedReview?.cancelled ? 'Review all files again' : 'Review all files'" :busy="!!selectedReview?.files" :disabled="(!details || !!selectedReview?.phase) && !selectedReview?.files"
            @click="selectedReview?.files ? cancelReview(selected.number) : pullReviews?.review(selected.number)" />
        </template>
      </ReviewToolbar>
      <TabsContent v-if="!details && !detailError && tab !== 'overview' && tab !== 'comments' && (tab !== 'description' || !description)" :value="tab" class="section-body text-sm text-muted-foreground">
        <ReviewProgress :label="`Loading ${tab}…`" />
      </TabsContent>
      <TabsContent value="overview" class="section-body">
        <ReportCard :key="selected.number" class="overview-report"
          :cancelled="selectedReview?.cancelled"
          :loading-overview="loadingOverview"
          :whole-review-busy="!!selectedReview?.files"
          :outdated-head="outdatedHead"
          :review-subject="`${terms.short} overview`" :busy="selectedReview?.overviewOnly" :read-only="!details || !!selectedReview?.phase"
          :report="details ? overviewResult?.report : savedOverview"
          :error="details ? overviewResult?.overviewError ?? overviewResult?.error : undefined"
          :progress-label="reviewActivity ?? (!details && !savedOverview ? `Loading ${terms.noun} details…` : undefined)"
          @chat="openChat" @summarise="pullReviews?.review(selected.number, 'manual', 'overview')" @cancel="cancelReview(selected.number)"
        >
          <template v-if="selectedReview?.writingSince !== undefined" #progress-detail>
            <OverviewElapsed :since="selectedReview.writingSince" />
          </template>
          <template v-if="overviewCounts" #default>
            <hr class="border-border">
            <PullReviewSummary :counts="overviewCounts" :truncated="details?.files.truncated ?? !!savedOverview?.coverage?.listTruncated" />
          </template>
        </ReportCard>
      </TabsContent>
      <TabsContent v-if="description" value="description" class="section-body space-y-3">
        <section v-if="hasDescription" class="hodges-report" aria-labelledby="description-review-heading">
          <header class="report-bar">
            <h3 id="description-review-heading" class="warden-label mb-0!"><img src="/favicon-32x32.png" width="22" height="22" alt=""> Hodges says…</h3>
            <CopyButton v-if="!descriptionProgress && verdictReason" :text="verdictReason" label="Copy description review" />
            <div class="ml-auto flex min-w-0 items-center justify-end gap-1">
              <ReviewActionButton v-if="details && (checkingDescription || checkKey)" :subject="checkingDescription && selectedReview?.files ? `whole ${terms.noun}` : 'title and description'" :busy="checkingDescription" :disabled="overviewBusy"
                @click="checkingDescription ? cancelReview(selected.number) : checkKey && pullReviews?.review(selected.number, 'manual', { descriptionKey: checkKey })" />
              <span v-if="!descriptionProgress && descriptionStatus" aria-live="polite">
                <DescriptionStatusPill :status="descriptionStatus" />
              </span>
            </div>
          </header>
          <p v-if="descriptionProgress" class="report-progress flex justify-center py-4">
            <ReviewProgress :label="descriptionProgress" />
          </p>
          <div v-else-if="(details && selectedReview?.descriptionError) || descriptionCheckMessage || verdictReason" class="report-body">
            <p v-if="details && selectedReview?.descriptionError" role="alert" class="notice">{{ selectedReview.descriptionError }}</p>
            <small v-if="descriptionCheckMessage" class="muted">{{ descriptionCheckMessage }}</small>
            <MarkdownText v-if="verdictReason" :text="verdictReason" reflow />
          </div>
        </section>
        <section class="hodges-report" aria-labelledby="author-description-heading">
          <header class="report-bar">
            <h3 id="author-description-heading" class="warden-label mb-0!"><FileText aria-hidden="true" class="size-4" /> Description</h3>
          </header>
          <div class="report-body">
            <PullMarkdown v-if="hasDescription" :text="description.description" reflow />
            <p v-else class="muted">No description provided.</p>
          </div>
        </section>
      </TabsContent>
      <TabsContent v-if="details" value="commits" class="section-body">
        <CommitList v-if="commitReviews" :key="selected.number" v-model:selected="selectedCommit" :repository="repository" :number="selected.number"
          :file-lists="commitFileLists" @files-loaded="(id, files) => commitFileLists.set(id, files)"
          :details="details" :reviews="commitReviews" :reviewing-pr="!!selectedReview?.phase && (!checkingDescription || !!selectedReview.files)" @chat="openChat" />
        <p v-else-if="!details.commits.truncated">No commits.</p>
        <p v-if="details.commits.truncated" class="notice">
          Some commits are not shown here. Open the {{ terms.short }} on {{ providerName }} for the full list.
        </p>
      </TabsContent>
      <TabsContent v-if="details" value="files" class="section-body">
        <p v-if="filterError" role="alert" class="notice">{{ filterError }}</p>
        <p v-if="shownRiskFilter !== 'all' && selectedFile && !visibleFile" class="muted text-xs">
          Filter by Exactly → All files to show the selected file.
        </p>
        <ChangedFiles
          v-if="fileReviews"
          :repository="repository"
          :pull-url="pullRequestUrl(repository, selected.number)"
          v-model:selected="visibleFile"
          v-model:collapsed-groups="collapsedFileGroups"
          :reviews="fileReviews"
          :files="details.files.items"
          :ranked-groups="matchingGroups"
          :risk-filter="shownRiskFilter"
          :host-files="selectedReview?.files"
          :preparing="awaitingFileResults || (!!selectedReview?.files && selectedReview.phase === 'queued')"
          :revision="details.revision"
          :head-commit="details.headCommit"
          :comment-count="comments?.commentCount"
          :comment-refresh="commentRefresh"
          @chat="openChat"
          @explain="openChat(undefined, $event)"
          @cancel-whole="cancelReview(selected.number)"
          @refresh="refreshDetails"
        >
          <template #filter>
            <FileRiskFilter :key="selected.number" :filter="shownRiskFilter" :disabled="filterDisabled"
              :match-count="matchCount" :total="details.files.items.length" @apply="applyRiskFilter" />
          </template>
        </ChangedFiles>
        <p v-else-if="!details.files.truncated">No changed files.</p>
        <p v-if="details.files.truncated" class="notice">
          Some files are not shown here. Open the {{ terms.short }} on {{ providerName }} for the full list.
        </p>
      </TabsContent>
      <TabsContent v-if="discussionCount" value="comments" class="section-body">
        <UserComments :comments="discussion" />
      </TabsContent>
    </Tabs>
  </template>
  <template v-else-if="refreshError">
    <Button v-if="workspace.narrow" size="sm" variant="ghost" @click="emit('back')"><ArrowLeft /> Repository list</Button>
    <ReviewHeading :repository="repository" :title="`${terms.title}s`" />
    <RepositoryError :repository="repository" :message="refreshError.message" @retry="retryList" />
  </template>
  <div v-else class="empty-pane">
    <span class="empty-mark"><GitPullRequest /></span>
    <p class="eyebrow">Review workspace</p>
    <h2>Select a branch or {{ terms.noun }}</h2>
    <p>
      Open a {{ terms.short }} from the list, or use + beside Branches to add a pushed branch.
    </p>
  </div>
</template>
