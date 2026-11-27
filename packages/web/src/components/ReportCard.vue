<script setup lang="ts">
import { ChevronDown } from "@lucide/vue";
import type { ReviewReport } from "@workspace/core/contracts";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import MarkdownText from "./MarkdownText";
import ReviewProgress from "./ReviewProgress.vue";
import RiskBreakdown from "./RiskBreakdown.vue";
import RiskPill from "./RiskPill.vue";

defineProps<{ file?: boolean; commit?: boolean; report?: ReviewReport; busy?: boolean; waiting?: boolean; preparing?: boolean; error?: string; cancelLabel?: string }>();
defineEmits<{ summarise: []; cancel: [] }>();
const expanded = ref(true);
</script>

<template>
  <section class="hodges-report" :class="{ 'file-report': file }" :aria-label="file ? 'Hodges file review' : commit ? 'Hodges commit review' : 'Hodges PR review'">
    <div class="report-bar">
      <strong class="warden-label"><img src="/favicon-32x32.png" width="22" height="22" alt=""> Hodges says…</strong>
      <Button v-if="report" variant="ghost" size="sm" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? "Hide" : "Show" }} review details <ChevronDown />
      </Button>
      <template v-if="busy">
        <ReviewProgress compact :queued="waiting" :preparing="preparing" />
        <Button size="sm" variant="outline" @click="$emit('cancel')">{{ cancelLabel ?? "Cancel" }}</Button>
      </template>
      <Button v-else size="sm" variant="outline" :class="{ 'summary-action': !report }" @click="$emit('summarise')">
        {{ error ? "Retry review" : report ? "Review again" : file ? "Review file" : commit ? "Review commit" : "Review PR" }}
      </Button>
      <RiskPill v-if="report" class="ml-auto" :level="report.level" :report="report" />
    </div>
    <div v-if="report && expanded" class="report-body">
      <div>
        <strong>{{ 'findings' in report ? "Summary" : "What changed" }}</strong>
        <MarkdownText :text="report.summary" reflow />
      </div>
      <div v-if="!('findings' in report)">
        <strong>Why this rating</strong>
        <MarkdownText :text="report.rationale" reflow />
      </div>
      <details v-if="!('findings' in report)">
        <summary class="font-bold">Risk by area</summary>
        <RiskBreakdown :scores="report.scores" />
      </details>
      <small v-if="'findings' in report">Based only on this file’s preview.</small>
      <small v-else-if="report.coverage">
        Individually reviewed {{ report.coverage.reviewed }} of {{ report.coverage.listed }} listed {{ report.coverage.listed === 1 ? "file" : "files" }}.
        <template v-if="report.coverage.digest">The overall review used {{ commit ? "the commit message" : "PR metadata" }} and selected file summaries and findings, not raw diffs. File entries omitted from the digest: {{ report.coverage.digest.omittedFileDetails }}.</template>
        <template v-else>The overall review used {{ commit ? "the commit message" : "PR metadata" }} and the diffs for completed file assessments.</template>
        <template v-if="report.coverage.failedReviews">File reviews that failed: {{ report.coverage.failedReviews }}. Review again to retry.</template>
        <template v-if="report.coverage.listed > report.coverage.reviewed + (report.coverage.failedReviews ?? 0)">Diffs unavailable: {{ report.coverage.listed - report.coverage.reviewed - (report.coverage.failedReviews ?? 0) }}.</template>
        <template v-if="report.coverage.partialDiffs">Partial diffs: {{ report.coverage.partialDiffs }}.</template>
        <template v-if="report.coverage.listTruncated">The provider’s file list is incomplete.</template>
        <template v-if="report.coverage.metadataPartial">{{ commit ? "The commit message was shortened." : "Some PR text or commit history was shortened." }}</template>
      </small>
    </div>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </section>
</template>
