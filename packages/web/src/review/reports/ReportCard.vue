<script setup lang="ts">
import { ChevronDown, MessageCircle, RefreshCw } from "@lucide/vue";
import type { PanelCoverage, ReviewReport } from "@workspace/core/contracts";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import CopyButton from "../../content/CopyButton.vue";
import MarkdownText from "../../content/MarkdownText";
import RepositoryLink from "../../repository/RepositoryLink.vue";
import { reviewActionLabel } from "../overview/pull-reviews";
import ReviewProgress from "./ReviewProgress.vue";
import RiskBreakdown from "./RiskBreakdown.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ file?: boolean; commit?: boolean; historical?: boolean; report?: ReviewReport; repository?: string; outdatedHead?: string; headCommit?: string; readOnly?: boolean; canReview?: boolean; busy?: boolean; waiting?: boolean; error?: string; cancelLabel?: string; progressLabel?: string }>();
defineEmits<{ summarise: []; cancel: []; chat: [id: string] }>();
const expanded = defineModel<boolean>("expanded", { default: true });
const chatHint = computed(() => {
  if (props.busy && !props.report) return "You can ask a question when the review finishes.";
  if (!props.report) return "A review is needed before you can ask a question.";
  if (!props.report.chatId) return "No conversation is available for this review.";
  if (props.report.previous || props.outdatedHead || props.historical) return "Open this review’s saved conversation.";
  return "Ask a question about this review.";
});
const reviewFooter = computed(() => {
  const { report, commit } = props;
  const sentences: string[] = [];
  if (report?.findings) {
    if (report.reviewedChunks) sentences.push(`Reviewed the complete diff in ${report.reviewedChunks} change blocks.`);
    else if (report.context === "deleted") sentences.push("Reviewed the file’s removal.");
    else if (report.context === "whole-file") sentences.push("Reviewed only the changed lines, using the full updated file for context.");
    else sentences.push("Reviewed the available diff.");
    if (report.partialDiff) sentences.push("Only part of the diff was available to the model.");
    if (report.findingCheck === "related") sentences.push("Hodges checked possible serious findings against related files.");
    else if (report.findingCheck === "local") sentences.push("Hodges checked possible serious findings using only this file. No related files were available.");
  } else if (report?.coverage) {
    const { listed, reviewed, reusedFiles, digest, overviewContextFiles, excludedFiles, failedReviews, partialDiffs, listTruncated, metadataPartial } = report.coverage;
    if (listed || !excludedFiles) {
      if (reusedFiles) {
        const fresh = reviewed - reusedFiles;
        sentences.push(`Reused ${reusedFiles} unchanged file ${reusedFiles === 1 ? "review" : "reviews"}; reviewed ${fresh} ${fresh === 1 ? "file" : "files"} this time.`);
      } else if (commit) sentences.push(`Reviewed ${reviewed} of ${listed} eligible ${listed === 1 ? "file" : "files"}.`);
      const source = commit ? "the commit message" : "the PR title and description";
      sentences.push(digest
        ? `This review used ${source} and selected file summaries and findings instead of full diffs. File reviews left out: ${digest.omittedFileDetails}.`
        : `This review used ${source}, file reviews and their diffs.`);
      if (overviewContextFiles) sentences.push(`It also used all or part of ${overviewContextFiles} updated ${overviewContextFiles === 1 ? "file" : "files"}.`);
      if (digest?.omittedSeriousFiles) sentences.push(`See Files for ${digest.omittedSeriousFiles} Risky or Dangerous file ${digest.omittedSeriousFiles === 1 ? "review" : "reviews"} left out of the overview.`);
    }
    if (excludedFiles) sentences.push(`Excluded from review: ${excludedFiles} ${excludedFiles === 1 ? "file" : "files"}.`);
    const unavailable = listed - reviewed - (failedReviews ?? 0);
    if (unavailable > 0) sentences.push(`Diffs unavailable: ${unavailable}.`);
    if (partialDiffs) sentences.push(`Partial diffs: ${partialDiffs}.`);
    if (listTruncated) sentences.push("The provider’s file list is incomplete.");
    if (metadataPartial) sentences.push(commit ? "The commit message was shortened." : "Some PR text was shortened.");
  }
  const models = report?.usedModels ?? (report?.model ? [report.model] : []);
  if (models.length || report?.reviewedAt !== undefined) {
    const by = models.length ? ` by ${new Intl.ListFormat().format(models)}` : "";
    const at = report?.reviewedAt !== undefined ? ` at ${new Date(report.reviewedAt).toLocaleString()}` : "";
    sentences.unshift(`Review generated${by}${at}.`);
  }
  return sentences.join(" ");
});
function panelNote(panel: PanelCoverage, subject: string) {
  const reason = {
    timeout: "A model timed out",
    unavailable: "Not all models returned a usable review",
    "reconciliation-timeout": "Combining the reviews timed out",
    "reconciliation-failed": "The reviews could not be combined",
  }[panel.reason];
  return `${reason}. ${subject} used ${panel.used} of ${panel.selected} selected models.`;
}
</script>

<template>
  <section class="hodges-report" :class="{ 'file-report': file }" :aria-label="file ? 'Hodges file review' : commit ? 'Hodges commit review' : 'Hodges PR review'">
    <fieldset class="report-bar min-w-0" aria-label="Review actions">
      <strong class="warden-label"><img src="/favicon-32x32.png" width="22" height="22" alt=""> Hodges says…</strong>
      <Button v-if="report" variant="ghost" size="xs" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? "Hide" : "Show" }} review details <ChevronDown aria-hidden="true" :class="{ 'rotate-180': expanded }" />
      </Button>
      <CopyButton v-if="report" :text="report.summary" label="Copy review summary" />
      <span class="inline-flex" :title="chatHint">
        <Button type="button" size="xs" variant="outline" class="text-primary" aria-controls="review-chat-panel"
          :disabled="!report?.chatId" :aria-description="chatHint" @click="report?.chatId && $emit('chat', report.chatId)">
          <MessageCircle aria-hidden="true" /> Ask Hodges
        </Button>
      </span>
      <template v-if="busy">
        <ReviewProgress v-if="(file || commit) && !progressLabel" compact :queued="waiting" />
        <Button size="xs" variant="outline" @click="$emit('cancel')">{{ cancelLabel ?? "Cancel review" }}</Button>
      </template>
      <Button v-else-if="!readOnly && (!file || canReview)" size="xs" variant="outline" :class="{ 'summary-action': !report }" @click="$emit('summarise')">
        <RefreshCw v-if="report || error" aria-hidden="true" />
        {{ reviewActionLabel(file ? "file" : commit ? "commit" : "PR", !!report, error) }}
      </Button>
      <div v-if="report" class="ml-auto flex min-w-0 items-center justify-end gap-1" :class="{ 'flex-[1_1_16rem]': !file && !commit }">
        <ReviewProgress v-if="progressLabel" class="min-w-0 shrink! [&>span]:truncate [&>svg]:shrink-0"
          :label="progressLabel" :title="progressLabel" :queued="waiting" />
        <RiskPill class="shrink-0" :level="report.level" :qualifier="report.previous ? 'Previous review' : undefined" />
      </div>
      <slot name="navigation" />
    </fieldset>
    <p v-if="progressLabel && !report" class="report-progress flex justify-center py-4">
      <ReviewProgress class="max-w-full" :label="progressLabel" :queued="waiting" />
    </p>
    <p v-if="repository && outdatedHead && headCommit" class="muted pt-[0.55rem] text-xs" role="status">
      Review out of date. Last reviewed <RepositoryLink :repository="repository" :reference="outdatedHead" :length="7" />; current head <RepositoryLink :repository="repository" :reference="headCommit" :length="7" />.
    </p>
    <div v-if="report ? expanded : $slots.default" class="report-body">
      <template v-if="report">
        <small v-if="report.previous && !outdatedHead">Saved review; the changes or review settings may differ now.</small>
        <MarkdownText :text="report.summary" reflow />
      </template>
      <slot />
      <details v-if="report && !report.findings && !(report.coverage?.excludedFiles && !report.coverage.listed)">
        <summary class="font-bold">Risk by area</summary>
        <RiskBreakdown :scores="report.scores" />
      </details>
      <small v-if="reviewFooter">{{ reviewFooter }}</small>
      <small v-if="report?.panelCoverage" class="muted">{{ panelNote(report.panelCoverage, "This review") }}</small>
      <small v-if="report && !report.findings && report.descriptionCheck?.panelCoverage" class="muted">{{ panelNote(report.descriptionCheck.panelCoverage, "The description check") }}</small>
    </div>
    <p v-if="report?.coverage?.failedReviews" class="muted text-xs" role="status">
      {{ report.coverage.failedReviews }} file {{ report.coverage.failedReviews === 1 ? "review" : "reviews" }} failed.
    </p>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </section>
</template>
