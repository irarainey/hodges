<script setup lang="ts">
import { MessageCircle } from "@lucide/vue";
import { displayOverviewSummary, type PanelCoverage, type ReviewReport } from "@workspace/core/contracts";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import CopyButton from "../../content/CopyButton.vue";
import MarkdownText from "../../content/MarkdownText";
import { usePreferences } from "../../preferences/preferences";
import { useRequestTerms } from "../../repository/provider-presentation";
import OverviewText from "../overview/OverviewText.vue";
import ReviewActionButton from "./ReviewActionButton.vue";
import ReviewProgress from "./ReviewProgress.vue";
import RiskBreakdown from "./RiskBreakdown.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ filePath?: string; commit?: boolean; branch?: boolean; historical?: boolean; report?: ReviewReport; outdatedHead?: string; readOnly?: boolean; loadingOverview?: boolean; wholeReviewBusy?: boolean; cancelled?: boolean; canReview?: boolean; actionInRow?: boolean; busy?: boolean; waiting?: boolean; error?: string; reviewSubject?: string; progressLabel?: string }>();
defineEmits<{ summarise: []; cancel: []; chat: [id: string] }>();
const terms = useRequestTerms();
const summary = computed(() => {
  const text = props.report?.summary ?? "";
  return props.filePath || props.commit ? text : displayOverviewSummary(text, props.branch ? "branch" : terms.short);
});
const sources = computed(() => !props.filePath && !props.commit && props.report && "sources" in props.report ? props.report.sources : undefined);
const modelNames = usePreferences().useModelNames(() => props.report?.usedModels ?? (props.report?.model ? [props.report.model] : []));
const savedFileChat = computed(() => !!props.filePath && props.historical);
const chatHint = computed(() => {
  if (props.loadingOverview) return "You can ask a question when the review finishes loading.";
  if (props.busy && !props.report) return "You can ask a question when the review finishes.";
  if (!props.report) return "A review is needed before you can ask a question.";
  if (!props.report.chatId) return "No conversation is available for this review.";
  if (savedFileChat.value) return "Read the saved conversation. Review the current file again to ask a new question.";
  if ((!props.filePath && props.report.previous) || props.outdatedHead || props.historical) return "Open this review’s saved conversation.";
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
    const { listed, reviewed, reusedFiles, groupedFiles, digest, overviewContextFiles, excludedFiles, failedReviews, partialDiffs, listTruncated, metadataPartial } = report.coverage;
    if (listed || !excludedFiles) {
      if (reusedFiles) {
        const fresh = reviewed - reusedFiles;
        sentences.push(`Reused ${reusedFiles} unchanged file ${reusedFiles === 1 ? "review" : "reviews"}; reviewed ${fresh} ${fresh === 1 ? "file" : "files"} this time.`);
      } else if (commit) sentences.push(`Reviewed ${reviewed} of ${listed} eligible ${listed === 1 ? "file" : "files"}.`);
      if (groupedFiles) sentences.push(`This overview combined all ${groupedFiles} completed file ${groupedFiles === 1 ? "review" : "reviews"} in groups. See Files for individual findings and diffs.`);
      else if (digest) sentences.push(`This review used file summaries and findings instead of full diffs. File details left out: ${digest.omittedFileDetails}.`);
      else sentences.push(commit ? "This review used the commit message, file reviews and their diffs." : "This overview used file reviews and their diffs.");
      if (overviewContextFiles) sentences.push(`It also used all or part of ${overviewContextFiles} updated ${overviewContextFiles === 1 ? "file" : "files"}.`);
      if (digest?.omittedSeriousFiles) sentences.push(`See Files for ${digest.omittedSeriousFiles} Risky or Dangerous file ${digest.omittedSeriousFiles === 1 ? "review" : "reviews"} not shown in detail here.`);
    }
    if (excludedFiles) sentences.push(`Excluded from review: ${excludedFiles} ${excludedFiles === 1 ? "file" : "files"}.`);
    const unavailable = listed - reviewed - (failedReviews ?? 0);
    if (unavailable > 0) sentences.push(`Diffs unavailable: ${unavailable}.`);
    if (partialDiffs) sentences.push(`Partial diffs: ${partialDiffs}.`);
    if (listTruncated) sentences.push("The provider’s file list is incomplete.");
    if (metadataPartial) sentences.push(commit ? "The commit message was shortened." : `Some ${props.branch ? "branch" : terms.short} text was shortened.`);
  }
  const models = modelNames.value ?? [];
  if (models.length || report?.reviewedAt !== undefined) {
    const by = models.length ? ` by ${new Intl.ListFormat().format(models)}` : "";
    const at = report?.reviewedAt !== undefined ? ` at ${new Date(report.reviewedAt).toLocaleString()}` : "";
    sentences.unshift(`Review generated${by}${at}.`);
  }
  return sentences.join(" ");
});
function panelNote(panel: PanelCoverage, subject: string) {
  const missing = panel.unavailableModels?.join(", ");
  const reason = {
    timeout: "A model timed out",
    unavailable: "Not all models returned a usable review",
    "reconciliation-timeout": "Combining the reviews timed out",
    "reconciliation-failed": "The reviews could not be combined",
  }[panel.reason];
  const notes = [];
  if (missing) notes.push(`Unavailable on GitHub Copilot for this review: ${missing}.`);
  if (!missing || panel.reason !== "unavailable") notes.push(`${reason}.`);
  notes.push(`${subject} used ${panel.used} of ${panel.selected} selected models.`);
  return notes.join(" ");
}
</script>

<template>
  <section class="hodges-report" :class="{ 'file-report': filePath }" :aria-label="filePath ? 'Hodges file review' : commit ? 'Hodges commit review' : branch ? 'Hodges branch review' : `Hodges ${terms.short} review`">
    <fieldset class="report-bar min-w-0" aria-label="Review actions">
      <strong class="warden-label"><img src="/favicon-32x32.png" width="22" height="22" alt=""> Hodges says…</strong>
      <CopyButton v-if="report && !cancelled" :text="filePath ? `${filePath}\n\n${summary}` : summary" label="Copy review summary" />
      <span v-if="!cancelled && !wholeReviewBusy && !(busy && !filePath && !commit)" class="inline-flex" :title="chatHint">
        <Button type="button" size="xs" variant="quiet" aria-controls="review-chat-panel"
          :disabled="loadingOverview || !report?.chatId" :aria-description="chatHint" @click="report?.chatId && $emit('chat', report.chatId)">
          <MessageCircle aria-hidden="true" /> {{ savedFileChat ? "View saved chat" : "Ask Hodges" }}
        </Button>
      </span>
      <div class="ml-auto flex min-w-0 items-center justify-end gap-1">
        <slot name="navigation" />
        <template v-if="!actionInRow && !cancelled">
          <ReviewProgress v-if="report && progressLabel" class="min-w-0 shrink! [&>span]:truncate [&>svg]:shrink-0"
            :label="progressLabel" :title="progressLabel" :queued="waiting" />
          <ReviewProgress v-else-if="busy && (filePath || commit) && !progressLabel" compact :queued="waiting" />
          <ReviewActionButton v-if="busy || loadingOverview || (!readOnly && (!filePath || canReview))" :busy="busy" :disabled="loadingOverview"
            :idle-label="!commit && !filePath ? (report || loadingOverview ? 'Rewrite overview' : 'Write overview') : undefined"
            :subject="reviewSubject ?? (commit ? 'latest commit' : `whole ${terms.noun}`)"
            @click="busy ? $emit('cancel') : $emit('summarise')" />
          <RiskPill v-if="report && commit" class="shrink-0" :level="report.level" :qualifier="outdatedHead ? 'Previous review' : undefined" />
        </template>
      </div>
    </fieldset>
    <p v-if="cancelled" class="py-4 text-center text-xs text-muted-foreground" role="status">Review cancelled. Choose <strong>Review all files again</strong> to restart.</p>
    <p v-else-if="progressLabel && !report" class="report-progress flex flex-wrap items-center justify-center gap-2 py-4">
      <ReviewProgress class="max-w-full" :label="progressLabel" :queued="waiting" />
      <slot name="progress-detail" />
    </p>
    <div v-if="!cancelled && (report || $slots.default)" class="report-body">
      <template v-if="report">
        <small v-if="report.previous && !outdatedHead">Saved review; the changes or review settings may differ now.</small>
        <OverviewText v-if="sources" :text="summary" :sources="sources" />
        <template v-else>
          <MarkdownText :text="summary" reflow />
          <small v-if="!filePath && !commit && report.coverage?.reviewed && !readOnly">
            This overview has no source links. Open Files to inspect the diff or choose Rewrite overview to update the explanation.
          </small>
        </template>
      </template>
      <slot />
      <details v-if="report && !(report.coverage?.excludedFiles && !report.coverage.listed)">
        <summary class="font-bold">Risk by area</summary>
        <RiskBreakdown :scores="report.scores" />
      </details>
      <small v-if="reviewFooter">{{ reviewFooter }}</small>
      <small v-if="report?.panelCoverage" class="muted">{{ panelNote(report.panelCoverage, report.findings && report.reviewedChunks ? "At least one block" : "This review") }}</small>
      <small v-if="report && !report.findings && report.descriptionCheck?.panelCoverage" class="muted">{{ panelNote(report.descriptionCheck.panelCoverage, "The description check") }}</small>
    </div>
    <p v-if="!cancelled && report?.coverage?.failedReviews" class="muted text-xs" role="status">
      {{ report.coverage.failedReviews }} file {{ report.coverage.failedReviews === 1 ? "review" : "reviews" }} failed.
    </p>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </section>
</template>
