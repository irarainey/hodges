<script setup lang="ts">
import { ArrowLeft, RefreshCw } from "@lucide/vue";
import type { LineChatSelection } from "@workspace/core/contracts";
import { excludedFileCategory } from "@workspace/core/risk";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import RepositoryLink from "../repository/RepositoryLink.vue";
import { summariseFileReviews } from "../review/files/file-list";
import { pullActivity, reviewActivityLabel } from "../review/overview/activity-label";
import OverviewElapsed from "../review/overview/OverviewElapsed.vue";
import PullReviewSummary from "../review/overview/PullReviewSummary.vue";
import ReportCard from "../review/reports/ReportCard.vue";
import ReviewActionButton from "../review/reports/ReviewActionButton.vue";
import ReviewProgress from "../review/reports/ReviewProgress.vue";
import ReviewHeading from "../workspace/ReviewHeading.vue";
import ReviewToolbar from "../workspace/ReviewToolbar.vue";
import BranchCommits from "./BranchCommits.vue";
import BranchFiles from "./BranchFiles.vue";
import type { BranchFileReviews } from "./branch-file-list";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace; fileReviews: BranchFileReviews; narrow: boolean; chatOpen: boolean }>();
const emit = defineEmits<{ back: []; toggleChat: []; chat: [id?: string, lines?: LineChatSelection] }>();
const { repository, selected, comparison, review, completed, fileActivity, progress, reading, reviewing, error, notice, refresh, runReview, writeOverview, cancel } = props.controller;
const tab = defineModel<string>("tab", { default: "overview" });
const selectedFile = defineModel<string>("selectedFile");
const counts = computed(() => summariseFileReviews(comparison.value?.files.items ?? [], completed.value, comparison.value?.head));
const filePhase = computed(() => progress.value?.phase === "files");
const fileCount = computed(() => {
  const count = filePhase.value && progress.value?.fileCount;
  const files = comparison.value?.files;
  return count ? `${count.checked}/${count.total}` : files && `${files.items.length}${files.truncated ? "+" : ""}`;
});
const commitCount = computed(() => {
  const commits = comparison.value?.commits;
  return commits && { count: commits.items.length, truncated: commits.truncated };
});
const activity = computed(() => reviewActivityLabel(progress.value, fileActivity.value?.running ? "running" : undefined, undefined, "branch"));
const canWrite = computed(() => completed.value.size > 0 && comparison.value?.files.items.every(file =>
  excludedFileCategory(file.path) || !file.patch || file.partial || completed.value.has(file.path)));
</script>

<template>
  <Button v-if="narrow" type="button" size="sm" variant="ghost" @click="$emit('back')"><ArrowLeft /> Repository list</Button>
  <ReviewHeading v-if="selected" branch :repository="repository" :title="selected" :source="selected" :target="comparison?.defaultBranch">
    <template v-if="comparison" #reference><RepositoryLink :repository="repository" :reference="comparison.head" /></template>
    <template v-if="comparison" #metadata>
      <p class="flex min-h-6 min-w-0 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
        Default branch tip <RepositoryLink :repository="repository" :reference="comparison.base" />
        <span aria-hidden="true">&middot;</span> Common ancestor <RepositoryLink :repository="repository" :reference="comparison.mergeBase" />
      </p>
    </template>
  </ReviewHeading>
  <p v-if="error && !comparison" class="notice" role="alert">{{ error }}</p>
  <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  <Tabs v-model="tab" class="review-tabs">
    <ReviewToolbar label="Branch sections" subject="branch" :overview-rating="review?.overview.level" :file-count="fileCount" :file-rating="counts.highest" :commit-count="commitCount"
      :chat-open="chatOpen" :chat-available="!!comparison" :review-busy="!!activity" @toggle-chat="emit('toggleChat')">
      <template v-if="progress?.phase === 'running'" #overview-icon>
        <ReviewProgress compact :label="pullActivity(progress, 'branch')" />
      </template>
      <template v-if="filePhase || fileActivity?.running" #files-icon>
        <ReviewProgress compact :preparing="filePhase" :count="progress?.fileCount" />
      </template>
      <template #actions>
        <ReviewActionButton v-if="comparison?.files.items.length" subject="whole branch" :idle-label="review ? 'Review all files again' : 'Review all files'"
          :disabled="!!fileActivity?.running || progress?.overviewOnly" :busy="reviewing && !progress?.overviewOnly" @click="reviewing ? cancel() : runReview()" />
        <Button type="button" size="xs" variant="quiet" :disabled="reviewing || fileActivity?.running"
          :aria-label="reading ? 'Cancel loading comparison' : 'Refresh branch comparison'" @click="reading ? cancel() : refresh()">
          <RefreshCw aria-hidden="true" />{{ reading ? "Cancel loading" : "Refresh" }}
        </Button>
      </template>
    </ReviewToolbar>
    <TabsContent v-if="comparison || !error" value="overview" class="section-body">
      <ReportCard class="overview-report" branch review-subject="branch overview"
        :report="reviewing ? undefined : review?.overview" :busy="progress?.overviewOnly" :read-only="!canWrite || reviewing || !!fileActivity?.running"
        :error="comparison ? error : undefined" :progress-label="activity ?? (reading ? 'Loading branch details…' : undefined)"
        @summarise="writeOverview" @cancel="cancel" @chat="emit('chat', $event)">
        <template v-if="progress?.writingSince !== undefined" #progress-detail><OverviewElapsed :since="progress.writingSince" /></template>
        <template v-if="comparison && !reviewing" #default>
          <template v-if="review || completed.size">
            <hr v-if="review" class="border-border">
            <PullReviewSummary :counts="counts" :truncated="comparison.files.truncated" />
          </template>
          <p v-else-if="!comparison.files.items.length && comparison.files.truncated" class="notice">The comparison did not return a complete file list. Refresh to try again.</p>
          <p v-else-if="!comparison.files.items.length" class="muted">No file changes compared with the common ancestor of <code>{{ comparison.defaultBranch }}</code>.</p>
          <p v-else class="muted">Choose <strong>Review all files</strong> to review the changed files and generate the overview.</p>
        </template>
      </ReportCard>
    </TabsContent>
    <TabsContent value="files" class="section-body">
      <BranchFiles v-if="comparison" v-model:selected="selectedFile" :controller="controller" :reviews="fileReviews"
        @chat="emit('chat', $event)" @explain="emit('chat', undefined, $event)" />
      <ReviewProgress v-else-if="reading" label="Loading files…" />
    </TabsContent>
    <TabsContent value="commits" class="section-body">
      <BranchCommits v-if="comparison" :comparison="comparison" :repository="repository" />
      <ReviewProgress v-else-if="reading" label="Loading commits…" />
    </TabsContent>
  </Tabs>
</template>
