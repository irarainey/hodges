<script setup lang="ts">
import { ChevronDown } from "@lucide/vue";
import type { PullReport } from "@workspace/core/contracts";
import { ref } from "vue";
import { Button } from "@/components/ui/button";
import type { FileReviewCount } from "../review/pull-reviews";
import MarkdownText from "./MarkdownText";
import ReviewProgress from "./ReviewProgress.vue";
import RiskBreakdown from "./RiskBreakdown.vue";
import RiskPill from "./RiskPill.vue";

defineProps<{ file?: boolean; report?: PullReport; busy?: boolean; waiting?: boolean; preparing?: boolean; fileCount?: FileReviewCount; error?: string; cancelLabel?: string }>();
defineEmits<{ summarise: []; cancel: [] }>();
const expanded = ref(true);
</script>

<template>
  <section class="hodges-report" :class="{ 'file-report': file }" :aria-label="file ? 'Hodges file review' : 'Hodges PR review'">
    <div class="report-bar">
      <strong class="warden-label"><img src="/favicon-32x32.png" width="22" height="22" alt=""> Hodges says…</strong>
      <Button v-if="report" variant="ghost" size="sm" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? "Hide" : "Show" }} review details <ChevronDown />
      </Button>
      <template v-if="busy">
        <ReviewProgress :queued="waiting" :preparing="preparing" :file-count="fileCount" />
        <Button size="sm" variant="ghost" @click="$emit('cancel')">{{ cancelLabel ?? "Cancel" }}</Button>
      </template>
      <Button v-else size="sm" variant="outline" :class="{ 'summary-action': !report }" @click="$emit('summarise')">
        {{ error ? "Retry review" : report ? "Review again" : file ? "Review file" : "Review PR" }}
      </Button>
      <RiskPill v-if="report" class="ml-auto" :level="report.level" :report="report" />
    </div>
    <div v-if="report && expanded" class="report-body">
      <div>
        <strong>What changed</strong>
        <MarkdownText :text="report.summary" reflow />
      </div>
      <div>
        <strong>Why this rating</strong>
        <MarkdownText :text="report.rationale" reflow />
      </div>
      <details v-if="!file">
        <summary class="font-bold">Risk by area</summary>
        <RiskBreakdown :scores="report.scores" />
      </details>
      <small v-if="file">Based only on this file’s preview.</small>
      <small v-else-if="report.coverage">
        Based on the PR description, changed code and file reviews.
        Reviewed {{ report.coverage.reviewed }} of {{ report.coverage.listed }} {{ report.coverage.listed === 1 ? "file" : "files" }}.
        <template v-if="report.coverage.reviewed < report.coverage.listed">{{ report.coverage.listed - report.coverage.reviewed }} {{ report.coverage.listed - report.coverage.reviewed === 1 ? "diff unavailable" : "diffs unavailable" }}.</template>
        <template v-if="report.coverage.partialDiffs">Partial diffs: {{ report.coverage.partialDiffs }}.</template>
        <template v-if="report.coverage.listTruncated">The provider’s file list is incomplete.</template>
        <template v-if="report.coverage.metadataPartial">Some PR text or commit history was shortened.</template>
      </small>
    </div>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </section>
</template>
