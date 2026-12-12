<script setup lang="ts">
import { ArrowLeft, ArrowRight, FileDiff, FileText, GitBranch, GitCommitHorizontal, GitPullRequest, Layers, MessageSquare, MessagesSquare, TriangleAlert, UserRound } from "@lucide/vue";
import type { CommitFileList, LineChatSelection } from "@workspace/core/contracts";
import { parseRepository, pullRequestUrl } from "@workspace/core/repositories";
import { computed, onScopeDispose, ref, shallowReactive, watch } from "vue";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApiClient } from "../api/injection";
import CopyButton from "../content/CopyButton.vue";
import MarkdownText from "../content/MarkdownText";
import PullMarkdown from "../content/PullMarkdown.vue";
import { providePullImages } from "../content/pull-image-context";
import { useCommentRead } from "../diff/provider-comments";
import UserComments from "../diff/UserComments.vue";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { repositoryProviders, useRequestTerms } from "../repository/provider-presentation";
import RepositoryLink from "../repository/RepositoryLink.vue";
import CommitList from "../review/commits/CommitList.vue";
import ChangedFiles from "../review/files/ChangedFiles.vue";
import FileRiskFilter from "../review/files/FileRiskFilter.vue";
import { filterFilesByRisk, groupChangedFiles, nearbyPreviews, type RankedGroup, summariseFileReviews } from "../review/files/file-list";
import { pullActivity, reviewActivityLabel } from "../review/overview/activity-label";
import DescriptionStatusPill from "../review/overview/DescriptionStatusPill.vue";
import OverviewElapsed from "../review/overview/OverviewElapsed.vue";
import PullReviewSummary from "../review/overview/PullReviewSummary.vue";
import { currentDescriptionCheck, currentDescriptionStatus, descriptionProgressLabel, missingDescriptionReason, reviewableDescriptionKey } from "../review/overview/pull-reviews";
import ApprovalPill from "../review/queue/ApprovalPill.vue";
import PullStatusBadges from "../review/queue/PullStatusBadges.vue";
import PullTimestamp from "../review/queue/PullTimestamp";
import { queueAssessment } from "../review/queue/queue-assessments";
import ReportCard from "../review/reports/ReportCard.vue";
import ReviewActionButton from "../review/reports/ReviewActionButton.vue";
import ReviewProgress from "../review/reports/ReviewProgress.vue";
import RiskPill from "../review/reports/RiskPill.vue";
import type { PullWorkspaceController } from "./pull-workspace";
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
const providerName = repositoryProviders[repo.provider].name;
const selectedReview = computed(() => selected.value && pullReviews.value?.states.get(selected.value.number));
const selectedQueueItem = computed(() => pullQueue.value?.items.value.find(pr => pr.number === selected.value?.number));
const checkingDescription = computed(() => selectedReview.value?.phase === "description");
const overviewBusy = computed(() => !!selectedReview.value?.phase && !checkingDescription.value);
const overviewResult = computed(() => overviewBusy.value ? undefined : selectedReview.value);
const savedOverview = computed(() => !details.value && !detailError.value && !overviewBusy.value ? description.value?.savedOverview : undefined);
const overviewTabRating = computed(() => details.value ? selectedReview.value?.report?.level : !overviewBusy.value ? openingBadges.value?.reviewLevel ?? savedOverview.value?.level : undefined);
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
const { comments: discussion, loading: discussionLoading, error: discussionError, reload: retryDiscussion } = useCommentRead(() => {
  const number = discussionNumber.value;
  if (number !== undefined) return signal => api.getPullComments(repository, number, signal);
}, () => comments.value?.commentCount, () => discussionVersion.value);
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
const fileGroups = computed(() => groupChangedFiles(details.value?.files.items ?? []));
const { selection: riskFilter, save: saveRiskFilter, disabled: filterDisabled, error: filterError } = props.controller.fileRiskFilter;
const rankedGroups = computed<RankedGroup[]>((previous) => {
  const reviews = fileReviews.value;
  return reviews ? fileGroups.value.map(({ label, files }) => ({
    label,
    ranked: reviews.rankFiles(files, selectedFile.value, previous?.find(group => group.label === label)?.ranked),
  })) : [];
});
const matchingGroups = computed(() => filterFilesByRisk(rankedGroups.value, riskFilter.value));
const matchCount = computed(() => matchingGroups.value.reduce((sum, group) => sum + group.ranked.length, 0));
const visibleFile = computed({
  get: () => riskFilter.value === "all" || matchingGroups.value.some(group => group.ranked.some(({file}) => file.path === selectedFile.value)) ? selectedFile.value : undefined,
  set: (path: string | undefined) => { selectedFile.value = path; },
});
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
    <span v-if="savedOverview && tab === 'overview'" class="ms-3">Updating {{ terms.short }} details…</span>
    <span v-if="cachedImageChecks" class="ms-3">Checking cached images for updates…</span>
  </Teleport>
  <template v-if="selected">
    <Button v-if="workspace.narrow" size="sm" variant="ghost" @click="emit('back')"
      ><ArrowLeft /> {{ terms.title }}s</Button
    >
    <header class="pr-heading">
      <h2 class="min-w-0 wrap-anywhere">{{ description?.title ?? selected.title }}</h2>
      <div class="crumb">
        <GitPullRequest aria-hidden="true" />
        <a :href="repo.url" target="_blank" rel="noopener noreferrer" class="text-primary underline underline-offset-2">{{ repo.label }}</a>
        <span aria-hidden="true">/</span>
        <RepositoryLink class="shrink-0" :repository="repository" :reference="selected.number" />
      </div>
      <p class="flex min-h-6 min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
        <UserRound class="size-4 shrink-0" aria-hidden="true" />
        <span class="sr-only">Author:</span>
        <span class="truncate font-medium text-foreground" :title="selected.author">{{ selected.author }}</span>
        <PullTimestamp :pull="selectedQueueItem ?? selected" class="pr-timestamp ml-auto max-w-[60%] shrink-0 truncate text-right" />
      </p>
      <p class="branches">
        <span class="inline-flex min-w-0 flex-wrap items-center gap-1">
          <GitBranch aria-hidden="true" /><span class="sr-only">From branch</span>
          <code>{{ selected.source }}</code>
          <ArrowRight aria-hidden="true" /><span class="sr-only">to branch</span>
          <code>{{ selected.target }}</code>
        </span>
        <span class="branch-flags inline-flex min-w-0 flex-wrap justify-end gap-1 self-start">
          <PullStatusBadges :pr="selectedQueueItem ?? selected" :has-comments="comments?.hasComments === true" :comment-count="comments?.commentCount" :new-comments="controller.commentUpdates.recent.has(selected.number)">
            <small v-if="comments?.hasComments === null" class="text-muted-foreground" :title="`Open the ${terms.short} on the repository website to check for comments.`">Comment activity unknown</small>
            <ApprovalPill v-if="feedback" show-label :feedback="feedback" />
            <small v-if="details && feedback?.approvalCount !== 0 && feedback?.approvedByMe === undefined" class="text-muted-foreground" title="Hodges couldn't confirm whether your repository account approved this change.">Your approval status unknown</small>
          </PullStatusBadges>
        </span>
      </p>
    </header>
    <p v-if="discussionError" role="status" class="notice">{{ terms.short }} discussion unavailable: {{ discussionError }}
      <Button type="button" size="xs" variant="quiet" @click="retryDiscussion">Retry loading comments</Button>
      <a class="text-primary underline" :href="pullRequestUrl(repository, selected.number)" target="_blank" rel="noopener noreferrer">Open {{ terms.short }}</a>
    </p>
    <p v-if="outdatedHead" role="status" class="mb-3 flex items-start gap-2 rounded-md border-l-2 border-red-500 bg-red-500/10 px-3 py-2 text-sm">
      <TriangleAlert aria-hidden="true" class="mt-0.5 size-4 shrink-0 text-red-700 dark:text-red-300" />
      <span><strong>Review out of date.</strong>
        The {{ terms.short }} head has changed since the review of <RepositoryLink :repository="repository" :reference="outdatedHead" :length="7" />.<template v-if="details?.headCommit"> Current head: <RepositoryLink :repository="repository" :reference="details.headCommit" :length="7" />.</template>
      </span>
    </p>
    <div v-if="detailError" class="notice flex flex-col items-start gap-2">
      <p role="alert">{{ detailError }}</p>
      <Button size="sm" variant="outline" @click="retryDetails()"
        >Retry loading {{ terms.short }} details</Button
      >
    </div>
    <Tabs v-model="tab" class="review-tabs">
      <div class="flex w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-0.75 pr-2">
        <TabsList :aria-label="`${terms.title} sections`" class="section-tabs h-auto min-w-0 max-w-full flex-wrap items-stretch p-0">
          <TabsTrigger value="overview">
            <ReviewProgress v-if="selectedReview?.phase === 'running'" compact :label="pullActivity(selectedReview, terms.short)" /><Layers v-else /> Overview
            <RiskPill v-if="overviewTabRating" class="tab-risk" :level="overviewTabRating" :title="`Last completed ${terms.short} review`" />
          </TabsTrigger>
          <TabsTrigger value="files">
            <ReviewProgress v-if="fileActivity || awaitingFileResults" compact :preparing="awaitingFileResults" :queued="fileActivity?.phase === 'queued' && !awaitingFileResults" :label="!awaitingFileResults ? fileActivity?.label : undefined" :count="selectedReview?.fileCount" /><FileDiff v-else /> Files
            <Badge v-if="fileTabCount !== undefined" as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">{{ fileTabCount }}</Badge>
            <RiskPill v-if="fileTabRating" class="tab-risk" :level="fileTabRating" :title="`Highest file rating for this ${terms.short} head`" />
          </TabsTrigger>
          <TabsTrigger value="description">
            <ReviewProgress v-if="descriptionProgress" compact :queued="!checkingDescription" :label="descriptionProgress" /><FileText v-else /> Description
            <span v-if="descriptionStatus" class="tab-risk inline-flex"><DescriptionStatusPill :status="descriptionStatus" /></span>
          </TabsTrigger>
          <TabsTrigger value="commits">
            <ReviewProgress v-if="commitReviews?.progressLabel" compact :queued="commitReviews.phase === 'queued'" :label="commitReviews.progressLabel" /><GitCommitHorizontal v-else /> Commits
            <Badge v-if="commitCount" as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">
              {{ commitCount.count }}{{ commitCount.truncated ? "+" : "" }}
            </Badge>
            <RiskPill v-if="commitRisk" class="tab-risk" :level="commitRisk" title="Latest review of the current head commit" />
          </TabsTrigger>
          <TabsTrigger v-if="discussionCount" value="comments">
            <MessageSquare aria-hidden="true" /> Comments
            <Badge as="span" variant="outline" class="min-w-7 border-muted-foreground/60 bg-background tabular-nums">{{ discussionCount }}</Badge>
          </TabsTrigger>
        </TabsList>
        <div class="ml-auto flex items-center gap-1">
          <ReviewActionButton :subject="`whole ${terms.noun}`" :idle-label="overviewTabRating || outdatedHead ? 'Review all files again' : 'Review all files'" :busy="!!selectedReview?.files" :disabled="(!details || !!selectedReview?.phase) && !selectedReview?.files"
            @click="selectedReview?.files ? cancelReview(selected.number) : pullReviews?.review(selected.number)" />
          <Button type="button" size="xs" variant="quiet"
            aria-controls="review-chat-panel" aria-label="Conversations" :aria-expanded="chatOpen" :disabled="!chatOpen && (!details || !!reviewActivity)"
            :title="chatOpen ? 'Close conversations' : reviewActivity ? 'Conversations are available when reviews finish.' : 'Open conversations'" @click="emit('toggleChat')">
            <MessagesSquare aria-hidden="true" /><span class="hidden @min-[40rem]:inline">Conversations</span>
          </Button>
        </div>
      </div>
      <TabsContent v-if="!details && !detailError && tab !== 'overview' && tab !== 'comments' && (tab !== 'description' || !description)" :value="tab" class="section-body text-sm text-muted-foreground">
        <ReviewProgress :label="`Loading ${tab}…`" />
      </TabsContent>
      <TabsContent v-if="details || !detailError" value="overview" class="section-body">
        <ReportCard :key="selected.number" class="overview-report"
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
        <p v-if="riskFilter !== 'all' && selectedFile && !visibleFile" class="muted text-xs">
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
          :risk-filter="riskFilter"
          :host-files="selectedReview?.files"
          :preparing="awaitingFileResults || (!!selectedReview?.files && selectedReview.phase === 'queued')"
          :revision="details.revision"
          :head-commit="details.headCommit"
          :comment-count="comments?.commentCount"
          @chat="openChat"
          @explain="openChat(undefined, $event)"
          @cancel-pr="cancelReview(selected.number)"
          @refresh="refreshDetails"
        >
          <template #filter>
            <FileRiskFilter :key="selected.number" :filter="riskFilter" :disabled="filterDisabled"
              :match-count="matchCount" :total="details.files.items.length" @apply="saveRiskFilter" />
          </template>
        </ChangedFiles>
        <p v-else-if="!details.files.truncated">No changed files.</p>
        <p v-if="details.files.truncated" class="notice">
          Some files are not shown here. Open the {{ terms.short }} on {{ providerName }} for the full list.
        </p>
      </TabsContent>
      <TabsContent v-if="discussionCount" value="comments" class="section-body space-y-2">
        <p class="muted text-sm">Comments on the {{ terms.short }} as a whole. For comments on a file, open <strong>Files</strong>.</p>
        <UserComments :comments="discussion" />
      </TabsContent>
    </Tabs>
  </template>
  <div v-else class="empty-pane">
    <span class="empty-mark"><GitPullRequest /></span>
    <p class="eyebrow">Review workspace</p>
    <h2>Select a {{ terms.noun }}</h2>
    <p>
      Choose a title from the list to see its description, commits and changed files.
    </p>
  </div>
</template>
