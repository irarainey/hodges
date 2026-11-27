<script setup lang="ts">
import { ChevronRight, GitCommitHorizontal } from "@lucide/vue";
import type { PullDetails } from "@workspace/core/pull-details";
import { computed } from "vue";
import type { createCommitReviews } from "../review/commit-reviews";
import MarkdownText from "./MarkdownText";
import ReportCard from "./ReportCard.vue";
import ReviewProgress from "./ReviewProgress.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{
  commits: PullDetails["commits"]["items"];
  reviews: ReturnType<typeof createCommitReviews>;
}>();
const selected = defineModel<string>("selected");
const rows = computed(() => props.commits.map(({ id, message }) => ({
  id, message,
  subject: message.trimStart().split(/\r?\n/, 1)[0] || "No commit message",
  review: props.reviews.states.get(id),
})));
</script>

<template>
  <ul class="change-list" aria-label="Commits">
    <li v-for="{ id, subject, message, review } in rows" :key="id">
      <button type="button" class="change-toggle" :aria-expanded="selected === id"
        @click="selected = selected === id ? undefined : id">
        <ChevronRight class="disclosure-chevron" aria-hidden="true" />
        <GitCommitHorizontal aria-hidden="true" />
        <code class="commit-sha" :title="id">{{ id.slice(0, 8) }}</code>
        <span class="flex-1 truncate text-sm">{{ subject }}</span>
        <ReviewProgress v-if="review?.phase" :queued="review.phase === 'queued'" />
        <small v-else-if="review?.error" class="muted">Review failed</small>
        <RiskPill v-if="review?.report" :level="review.report.level" :qualifier="review.report.previous ? 'Previous review' : undefined" />
        <small v-else-if="!review?.phase && !review?.error" class="muted">Not reviewed</small>
      </button>
      <section v-if="selected === id" class="grid min-w-0 gap-2 p-3 wrap-anywhere"
        :aria-label="`Details for commit ${id.slice(0, 8)}`">
        <ReportCard commit :report="review?.report" :busy="!!review?.phase"
          :waiting="review?.phase === 'queued'" :error="review?.error"
          @summarise="reviews.review(id)" @cancel="reviews.cancel(id)" />
        <MarkdownText v-if="message.trim()" :text="message" />
      </section>
    </li>
  </ul>
</template>
