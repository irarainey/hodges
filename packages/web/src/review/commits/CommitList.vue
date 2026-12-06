<script setup lang="ts">
import { ChevronRight } from "@lucide/vue";
import { type CommitFileList, filesFromPullComparison, type PullReport } from "@workspace/core/contracts";
import type { PullDetails } from "@workspace/core/pull-details";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import { webPullActivity } from "../../api/activity";
import { useApiClient } from "../../api/injection";
import MarkdownText from "../../content/MarkdownText";
import CommitPill from "../../repository/CommitPill.vue";
import ReportCard from "../reports/ReportCard.vue";
import ReviewActionButton from "../reports/ReviewActionButton.vue";
import ReviewProgress from "../reports/ReviewProgress.vue";
import RiskPill from "../reports/RiskPill.vue";
import CommitFiles from "./CommitFiles.vue";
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
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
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
      subject: message.trimStart().split(/\r?\n/, 1)[0] || "No commit message",
      firstReview: !report && !saved,
    };
  });
});
</script>

<template>
  <ul class="change-list" aria-label="Commits">
    <li v-for="{ id, subject, message, committedAt, review, head, report, firstReview } in rows" :key="id">
      <div class="change-toggle @max-[32rem]:flex-wrap" :class="{ 'is-open': selected === id }">
        <button type="button" class="file-disclosure mt-0.5 self-start" :aria-expanded="selected === id" :aria-label="`Details for ${subject}`"
          @click="selected = selected === id ? undefined : id">
          <ChevronRight class="disclosure-chevron" aria-hidden="true" />
        </button>
        <div class="min-w-0 flex-1">
          <div class="truncate text-sm font-medium" :title="subject">{{ subject }}</div>
          <div class="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
            <CommitPill :repository="repository" :commit="id" />
            <Badge v-if="head" as="span" variant="outline" title="Current head">HEAD</Badge>
            <time v-if="committedAt !== undefined" class="inline-flex items-center gap-1.5 tabular-nums" :datetime="new Date(committedAt).toISOString()">
              <span aria-hidden="true">&middot;</span>{{ dateTime.format(committedAt) }}
            </time>
          </div>
        </div>
        <div class="flex max-w-1/2 items-center justify-end gap-1 self-start @max-[32rem]:max-w-full @max-[32rem]:basis-full">
          <ReviewProgress v-if="review?.phase" class="min-w-0 shrink! [&>span]:truncate [&>svg]:shrink-0"
            :queued="review.phase === 'queued'" :label="reviews.progressLabel" :title="reviews.progressLabel" />
          <small v-else-if="review?.error" class="muted">Review failed</small>
          <ReviewActionButton class="relative" :subject="`commit ${id.slice(0, 8)}`" :busy="!!review?.phase" :first-review="firstReview"
            :disabled="!review?.phase && (reviewingPr || !!reviews.active)" @click="review?.phase ? reviews.cancel() : reviews.review(id)" />
          <RiskPill v-if="report" :level="report.level" :qualifier="head ? undefined : 'Historical review'" />
        </div>
      </div>
      <section v-if="selected === id" class="grid min-w-0 gap-2 p-3 wrap-anywhere"
        :aria-label="`Details for commit ${id.slice(0, 8)}`">
        <p v-if="review?.error" role="alert" class="notice">{{ review.error }}</p>
        <ReportCard v-if="report" commit action-in-row :historical="!head" :report="report" @chat="$emit('chat', $event)" />
        <MarkdownText v-if="message.trim()" :text="message" reflow="all" />
        <CommitFiles :files="fileLists.get(id)" :saved-count="details.commitFileCounts?.[id]" :load="signal => loadFiles(id, signal)" @toggle="webPullActivity('toggleCommitFiles', repository, number)('completed')" />
      </section>
    </li>
  </ul>
</template>
