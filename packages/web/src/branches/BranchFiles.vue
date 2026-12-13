<script setup lang="ts">
import type { FileRiskFilter as RiskFilter } from "@workspace/core/workspace-preferences";
import { ref } from "vue";
import { webActivity } from "../api/activity";
import ChangedFiles from "../review/files/ChangedFiles.vue";
import FileRiskFilter from "../review/files/FileRiskFilter.vue";
import { rankFilesByRisk } from "../review/files/file-list";
import { useVisibleFileList } from "../review/files/visible-file-list";
import { branchFileReviews } from "./branch-file-list";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace }>();
const { comparison, repository, completed, hostFiles, reviewing, fileActivity } = props.controller;
const reviews = branchFileReviews(props.controller);
const selected = ref<string>();
const collapsedGroups = ref<string[]>([]);
const filter = ref<RiskFilter>("all");
const { matchingGroups, matchCount, visibleFile } = useVisibleFileList(
  () => comparison.value?.files.items ?? [],
  (files, path, previous) => rankFilesByRisk(files, completed.value, reviews.visibleFile, path, previous),
  selected, filter,
);
function applyFilter(value: RiskFilter) {
  filter.value = value;
  webActivity("filterFilesByRisk")("completed");
}
function collapse(groups: string[]) {
  collapsedGroups.value = groups;
  webActivity("toggleFileGroup")("completed");
}
</script>

<template>
  <template v-if="comparison">
    <p v-if="selected && !visibleFile" class="muted text-xs">Filter by Exactly → All files to show the selected file.</p>
    <ChangedFiles v-if="comparison.files.items.length" v-model:selected="visibleFile" :collapsed-groups="collapsedGroups" @update:collapsed-groups="collapse"
      :repository="repository" :reviews="reviews" :files="comparison.files.items" :ranked-groups="matchingGroups" :risk-filter="filter"
      :host-files="hostFiles" :head-commit="comparison.head" :revision="comparison.revision" :review-disabled="reviewing || fileActivity?.running" @cancel-whole="controller.cancel">
      <template #filter>
        <FileRiskFilter :filter="filter" :disabled="false" :match-count="matchCount" :total="comparison.files.items.length" @apply="applyFilter" />
      </template>
    </ChangedFiles>
    <p v-else-if="!comparison.files.truncated">No changed files.</p>
    <p v-if="comparison.files.truncated" class="notice">GitHub returned an incomplete file list.</p>
  </template>
</template>
