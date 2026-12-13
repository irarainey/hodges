<script setup lang="ts">
import { type CommitFileList, filesFromPullComparison, type PullReport } from "@workspace/core/contracts";
import type { PullDetails } from "@workspace/core/pull-details";
import { computed } from "vue";
import { webPullActivity } from "../../api/activity";
import { useApiClient } from "../../api/injection";
import ReportCard from "../reports/ReportCard.vue";
import ReviewActionButton from "../reports/ReviewActionButton.vue";
import ReviewProgress from "../reports/ReviewProgress.vue";
import RiskPill from "../reports/RiskPill.vue";
import CommitFiles from "./CommitFiles.vue";
import CommitRow from "./CommitRow.vue";
import type { createCommitReviews } from "./commit-reviews";

const props = defineProps<{
  repository: string;
  number: number;
  details: PullDetails;
  fileLists: ReadonlyMap<string, CommitFileList>;
  reviews: ReturnType<typeof createCommitReviews>;
  reviewingPr: boolean;
}>();
const emit = defineEmits<{ chat: [id: string]; filesLoaded: [id: string, files: CommitFileList] }>();
const selected = defineModel<string>("selected");
const api = useApiClient();
async function loadFiles(commit: string, signal: AbortSignal) {
  const details = props.details;
  const files = filesFromPullComparison(details, commit) ?? await api.getCommitFiles(props.repository, props.number, commit, signal);
  signal.throwIfAborted();
  if (props.details === details) emit("filesLoaded", commit, files);
}
const latestSaved = computed(() => {
  const reports = new Map<string, PullReport>();
  for (const { id, report } of props.reviews.history)
    if (!reports.has(id)) reports.set(id, report);
  return reports;
});
const rows = computed(() => {
  const head = props.reviews.head;
  const commits = props.details.commits.items;
  const listed = head && !commits.some(c => c.id === head)
    ? [{ id: head, message: "" }, ...commits] : commits;
  return listed.map(({ id, message, committedAt }) => {
    const review = props.reviews.states.get(id);
    const saved = latestSaved.value.get(id);
    const report = review || id === head ? review?.report : saved;
    return {
      id, message, committedAt, head: id === head, review, report,
      firstReview: !report && !saved,
    };
  });
});
</script>

<template>
  <ul class="change-list" aria-label="Commits">
    <CommitRow v-for="{ id, message, committedAt, review, head, report, firstReview } in rows" :key="id"
      v-model:selected="selected" :repository="repository" :id="id" :message="message" :committed-at="committedAt" :head="head">
      <template #actions>
        <ReviewProgress v-if="review?.phase" class="min-w-0 shrink! [&>span]:truncate [&>svg]:shrink-0"
          :queued="review.phase === 'queued'" :label="reviews.progressLabel" :title="reviews.progressLabel" />
        <small v-else-if="review?.error" class="muted">Review failed</small>
        <ReviewActionButton class="relative" :subject="`commit ${id.slice(0, 8)}`" :busy="!!review?.phase" :first-review="firstReview"
          :disabled="!review?.phase && (reviewingPr || !!reviews.active)" @click="review?.phase ? reviews.cancel() : reviews.review(id)" />
        <RiskPill v-if="report" :level="report.level" :qualifier="head ? undefined : 'Historical review'" />
      </template>
      <template #report>
        <p v-if="review?.error" role="alert" class="notice">{{ review.error }}</p>
        <ReportCard v-if="report" commit action-in-row :historical="!head" :report="report" @chat="$emit('chat', $event)" />
      </template>
      <CommitFiles :files="fileLists.get(id)" :saved-count="details.commitFileCounts?.[id]" :load="signal => loadFiles(id, signal)" @toggle="webPullActivity('toggleCommitFiles', repository, number)('completed')" />
    </CommitRow>
  </ul>
</template>
