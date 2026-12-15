<script setup lang="ts">
import type { LineChatSelection } from "@workspace/core/contracts";
import type { FileRiskFilter as RiskFilter } from "@workspace/core/workspace-preferences";
import { computed, ref } from "vue";
import { webActivity } from "../api/activity";
import ChangedFiles from "../review/files/ChangedFiles.vue";
import FileRiskFilter from "../review/files/FileRiskFilter.vue";
import { rankFilesByRisk } from "../review/files/file-list";
import { useVisibleFileList } from "../review/files/visible-file-list";
import { useOverviewSources } from "../review/overview/source-navigation";
import type { BranchFileReviews } from "./branch-file-list";
import type { BranchWorkspace } from "./branch-workspace";

const props = defineProps<{ controller: BranchWorkspace; reviews: BranchFileReviews }>();
const emit = defineEmits<{ chat: [id: string]; explain: [selection: LineChatSelection] }>();
const { comparison, repository, completed, hostFiles, reviewing, fileActivity, restoring } = props.controller;
const selected = defineModel<string>("selected");
const collapsedGroups = ref<string[]>([]);
const filter = ref<RiskFilter>("all");
const sourceNavigation = useOverviewSources();
const shownFilter = computed(() => sourceNavigation?.revealAll.value ? "all" : filter.value);
const { matchingGroups, matchCount, visibleFile } = useVisibleFileList(
  () => comparison.value?.files.items ?? [],
  (files, path, previous) => rankFilesByRisk(files, completed.value, props.reviews.visibleFile, path, previous),
  selected, shownFilter,
);
function applyFilter(value: RiskFilter) {
  if (sourceNavigation) sourceNavigation.revealAll.value = false;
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
      :repository="repository" :reviews="reviews" :files="comparison.files.items" :ranked-groups="matchingGroups" :risk-filter="shownFilter"
      :host-files="hostFiles" :head-commit="comparison.head" :revision="comparison.revision" :review-disabled="restoring || reviewing || !!fileActivity?.phase" @cancel-whole="controller.cancel"
      @chat="emit('chat', $event)" @explain="emit('explain', $event)">
      <template #filter>
        <FileRiskFilter :filter="shownFilter" :disabled="false" :match-count="matchCount" :total="comparison.files.items.length" @apply="applyFilter" />
      </template>
    </ChangedFiles>
    <p v-else-if="!comparison.files.truncated">No changed files.</p>
    <p v-if="comparison.files.truncated" class="notice">The branch file list is incomplete.</p>
  </template>
</template>
