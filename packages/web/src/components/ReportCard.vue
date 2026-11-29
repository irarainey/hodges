<script setup lang="ts">
import { ChevronDown, MessageCircle, RefreshCw } from "@lucide/vue";
import type { PanelCoverage, ReviewReport } from "@workspace/core/contracts";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import type { ReviewCount } from "../review/pull-reviews";
import CopyButton from "./CopyButton.vue";
import MarkdownText from "./MarkdownText";
import RepositoryLink from "./RepositoryLink.vue";
import ReviewProgress from "./ReviewProgress.vue";
import RiskBreakdown from "./RiskBreakdown.vue";
import RiskPill from "./RiskPill.vue";

const props = defineProps<{ file?: boolean; commit?: boolean; historical?: boolean; report?: ReviewReport; repository?: string; outdatedHead?: string; headCommit?: string; readOnly?: boolean; canReview?: boolean; busy?: boolean; waiting?: boolean; preparing?: boolean; reviewingPr?: boolean; count?: ReviewCount; unit?: "Files" | "Commits"; error?: string; cancelLabel?: string }>();
defineEmits<{ summarise: []; cancel: []; chat: [id: string] }>();
const expanded = defineModel<boolean>("expanded", { default: true });
const reviewFooter = computed(() => {
  const { report, commit } = props;
  const sentences: string[] = [];
  if (report?.findings) {
    if (report.context === "deleted") sentences.push("Reviewed the file’s removal.");
    else if (report.context === "whole-file") sentences.push("Reviewed the diff with the full post-change file for context. Only changed lines were assessed.");
    else sentences.push("Reviewed the available diff.");
    if (report.findingCheck === "related") sentences.push("A second pass checked potential serious findings against related source files.");
    else if (report.findingCheck === "local") sentences.push("A second pass checked potential serious findings using this file only; no related source was available.");
  } else if (report?.coverage) {
    const { listed, reviewed, reusedFiles, digest, overviewContextFiles, excludedFiles, failedReviews, partialDiffs, listTruncated, metadataPartial } = report.coverage;
    if (listed || !excludedFiles) {
      if (reusedFiles) {
        const fresh = reviewed - reusedFiles;
        sentences.push(`Reused ${reusedFiles} unchanged file ${reusedFiles === 1 ? "review" : "reviews"}; reviewed ${fresh} ${fresh === 1 ? "file" : "files"} this time.`);
      } else sentences.push(`Individually reviewed ${reviewed} of ${listed} eligible ${listed === 1 ? "file" : "files"}.`);
      const source = commit ? "the commit message" : "the PR title and description";
      sentences.push(digest
        ? `The overall review used ${source} and selected file summaries and findings, not raw diffs. File assessments omitted: ${digest.omittedFileDetails}.`
        : `The overall review used ${source}, file reviews and their diffs.`);
      if (overviewContextFiles) sentences.push(`It also used post-change text from ${overviewContextFiles} touched ${overviewContextFiles === 1 ? "file" : "files"}, in full or as excerpts.`);
      if (digest?.omittedSeriousFiles) sentences.push(`Of the omitted file reviews, ${digest.omittedSeriousFiles} were rated Risky or Dangerous. See Files for their findings.`);
    }
    if (excludedFiles) sentences.push(`Excluded from review: ${excludedFiles} ${excludedFiles === 1 ? "file" : "files"}.`);
    if (failedReviews) sentences.push(`File reviews that failed: ${failedReviews}. Review again to retry.`);
    const unavailable = listed - reviewed - (failedReviews ?? 0);
    if (unavailable > 0) sentences.push(`Diffs unavailable: ${unavailable}.`);
    if (partialDiffs) sentences.push(`Partial diffs: ${partialDiffs}.`);
    if (listTruncated) sentences.push("The provider’s file list is incomplete.");
    if (metadataPartial) sentences.push(commit ? "The commit message was shortened." : "Some PR text was shortened.");
  }
  return sentences.join(" ");
});
function panelNote(panel: PanelCoverage, subject: string) {
  const reason = {
    timeout: "A reviewer timed out",
    unavailable: "Not every reviewer returned a usable result",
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
      <CopyButton v-if="report" :text="report.summary" label="Copy review body" />
      <Button v-if="report?.chatId && !report.previous && !outdatedHead && !historical" type="button" size="xs" variant="ghost" aria-controls="review-chat-panel" @click="$emit('chat', report.chatId)">
        <MessageCircle aria-hidden="true" /> Ask Hodges
      </Button>
      <template v-if="busy">
        <ReviewProgress :compact="!count && !reviewingPr" :reviewing-pr="reviewingPr" :queued="waiting" :preparing="preparing" :count="count" :unit="unit" />
        <Button size="xs" variant="outline" @click="$emit('cancel')">{{ cancelLabel ?? "Cancel" }}</Button>
      </template>
      <Button v-else-if="!readOnly && (!file || canReview)" size="xs" :variant="report ? 'ghost' : 'outline'" :class="{ 'summary-action': !report }" @click="$emit('summarise')">
        <RefreshCw v-if="report || error" aria-hidden="true" />
        {{ error ? "Retry review" : report ? "Review again" : file ? "Review file" : commit ? "Review commit" : "Review PR" }}
      </Button>
      <RiskPill v-if="report" class="ml-auto" :level="report.level" :qualifier="report.previous ? 'Previous review' : undefined" />
      <slot name="navigation" />
    </fieldset>
    <p v-if="repository && outdatedHead && headCommit" class="muted pt-[0.55rem] text-xs" role="status">
      Review out of date. Last reviewed <RepositoryLink :repository="repository" :reference="outdatedHead" :length="7" />; current head <RepositoryLink :repository="repository" :reference="headCommit" :length="7" />.
    </p>
    <div v-if="report && expanded" class="report-body">
      <small v-if="report.previous && !outdatedHead">Saved review; the changes or review settings may differ now.</small>
      <MarkdownText :text="report.summary" reflow />
      <details v-if="!report.findings && !(report.coverage?.excludedFiles && !report.coverage.listed)">
        <summary class="font-bold">Risk by area</summary>
        <RiskBreakdown :scores="report.scores" />
      </details>
      <small v-if="reviewFooter">{{ reviewFooter }}</small>
      <small v-if="report.panelCoverage" class="muted">{{ panelNote(report.panelCoverage, "This review") }}</small>
      <small v-if="!report.findings && report.descriptionCheck?.panelCoverage" class="muted">{{ panelNote(report.descriptionCheck.panelCoverage, "The description check") }}</small>
    </div>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
  </section>
</template>
