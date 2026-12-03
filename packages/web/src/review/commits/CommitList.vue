<script setup lang="ts">
import { ChevronRight, GitCommitHorizontal } from "@lucide/vue";
import type { CommitAuditEntry } from "@workspace/core/contracts";
import type { PullDetails } from "@workspace/core/pull-details";
import { computed } from "vue";
import { Badge } from "@/components/ui/badge";
import MarkdownText from "../../content/MarkdownText";
import RepositoryLink from "../../repository/RepositoryLink.vue";
import ReportCard from "../reports/ReportCard.vue";
import ReviewProgress from "../reports/ReviewProgress.vue";
import RiskPill from "../reports/RiskPill.vue";
import type { createCommitReviews } from "./commit-reviews";

const props = defineProps<{
  repository: string;
  commits: PullDetails["commits"]["items"];
  reviews: ReturnType<typeof createCommitReviews>;
  reviewingPr: boolean;
}>();
defineEmits<{ chat: [id: string] }>();
const selected = defineModel<string>("selected");
const rows = computed(() => {
  const history = new Map<string, CommitAuditEntry[]>();
  for (const entry of props.reviews.history) {
    const list = history.get(entry.id) ?? [];
    list.push(entry);
    history.set(entry.id, list);
  }
  const head = props.reviews.head;
  const listed = head && !props.commits.some(c => c.id === head)
    ? [{ id: head, message: "" }, ...props.commits] : props.commits;
  return listed.map(({ id, message }) => ({
    id, message, head: id === head,
    subject: message.trimStart().split(/\r?\n/, 1)[0] || "No commit message",
    review: id === head ? props.reviews.current : undefined,
    history: history.get(id),
    error: props.reviews.errors.get(id),
  }));
});
</script>

<template>
  <ul class="change-list" aria-label="Commits">
    <li v-for="{ id, subject, message, review, head, history, error } in rows" :key="id">
      <div class="change-toggle @max-[32rem]:flex-wrap" :class="{ 'is-open': selected === id }">
        <button type="button" class="file-disclosure" :aria-expanded="selected === id" :aria-label="`Details for ${subject}`"
          @click="selected = selected === id ? undefined : id">
          <ChevronRight class="disclosure-chevron" aria-hidden="true" />
          <GitCommitHorizontal aria-hidden="true" />
        </button>
        <RepositoryLink class="commit-sha relative" :repository="repository" :reference="id" />
        <span class="flex-1 truncate text-sm">{{ subject }}</span>
        <Badge v-if="head" as="span" variant="outline" title="Current head">HEAD</Badge>
        <div class="flex max-w-1/2 items-center justify-end gap-1 @max-[32rem]:max-w-full @max-[32rem]:basis-full">
          <ReviewProgress v-if="review?.phase" class="max-w-full [&>span]:truncate [&>svg]:shrink-0"
            :queued="review.phase === 'queued'" :label="reviews.progressLabel" :title="reviews.progressLabel" />
          <small v-else-if="review?.error" class="muted">Review failed</small>
          <RiskPill v-if="review?.report" :level="review.report.level" />
          <RiskPill v-else-if="!head && history?.length" :level="history[0].report.level" qualifier="Historical review" />
          <Badge v-else-if="!review?.phase && !review?.error" variant="secondary" class="risk-label">Not reviewed</Badge>
        </div>
      </div>
      <section v-if="selected === id" class="grid min-w-0 gap-2 p-3 wrap-anywhere"
        :aria-label="`Details for commit ${id.slice(0, 8)}`">
        <ReportCard v-if="head" commit :read-only="reviewingPr" :report="review?.report" :busy="!!review?.phase"
          :waiting="review?.phase === 'queued'" :error="review?.error"
          @chat="$emit('chat', $event)" @summarise="reviews.review()" @cancel="reviews.cancel()" />
        <p v-else-if="error" role="alert" class="notice">{{ error }}</p>
        <details v-if="history?.length">
          <summary>Review history ({{ history.length }})</summary>
          <p class="muted">Earlier reviews do not affect the current rating.</p>
          <div v-for="(entry, index) in history" :key="index" class="mt-2">
            <small v-if="entry.reviewedAt">{{ new Date(entry.reviewedAt).toLocaleString() }}</small>
            <ReportCard commit read-only historical :report="entry.report" @chat="$emit('chat', $event)" />
          </div>
        </details>
        <MarkdownText v-if="message.trim()" :text="message" />
      </section>
    </li>
  </ul>
</template>
