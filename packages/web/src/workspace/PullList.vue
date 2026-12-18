<script setup lang="ts">
import { ChevronDown, ChevronLeft, ChevronRight, Plus, RefreshCw } from "@lucide/vue";
import { type PullSummary, pullPageSize } from "@workspace/core/repositories";
import { ToolbarButton, ToolbarRoot } from "reka-ui";
import { computed, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { Button } from "@/components/ui/button";
import { useSession } from "../account/session";
import BranchSection from "../branches/BranchSection.vue";
import { useRequestTerms } from "../repository/provider-presentation";
import RemoveRepositoryButton from "../repository/RemoveRepositoryButton.vue";
import RepositoryErrorCard from "../repository/RepositoryErrorCard.vue";
import RepositoryLink from "../repository/RepositoryLink.vue";
import RepositoryPicker from "../repository/RepositoryPicker.vue";
import PullListSort from "../review/queue/PullListSort.vue";
import PullQueueFilters from "../review/queue/PullQueueFilters.vue";
import PullQueueRow from "../review/queue/PullQueueRow.vue";
import ReviewProgress from "../review/reports/ReviewProgress.vue";
import BranchPullSplit from "./BranchPullSplit.vue";
import type { PullWorkspaceController } from "./pull-workspace";
import { useWorkspace } from "./workspace";

const props = defineProps<{ controller: PullWorkspaceController }>();
const emit = defineEmits<{ open: [pr: PullSummary, focusDetails?: boolean]; branch: [name: string]; errorDetails: [] }>();
const workspace = useWorkspace();
const session = useSession();
const terms = useRequestTerms();
const { repository, branches, selected, detailError, pullQueue, listSort, commentUpdates, pullReviews, fileReviews, commitsByPull, cancelReview, close } = props.controller;
const { selection, setSort, saving: savingSort, error: sortError, rows } = listSort;
const tools = [{ key: "filter", label: "Filter" }, { key: "sort", label: "Sort" }] as const;
const openTool = ref<(typeof tools)[number]["key"]>();
const activeFilterCount = computed(() => pullQueue.value?.tags.value.length ?? 0);
const fileActivity = computed(() => fileReviews.value?.activity.value);
const page = ref(1);
const items = computed(() => pullQueue.value?.items.value ?? []);
const unreadPull = computed(() => {
  const [first] = commentUpdates.unread;
  return items.value.find(pr => pr.number === first);
});
const pageCount = computed(() => Math.max(1, Math.ceil(rows.value.length / pullPageSize)));
const pageItems = computed(() => rows.value.slice((page.value - 1) * pullPageSize, page.value * pullPageSize));
watch([() => pullQueue.value?.tags.value, () => selection.value.field, () => selection.value.direction], () => { page.value = 1; });
watch(pageCount, count => { if (page.value > count) page.value = count; });
const refreshing = computed(() => pullQueue.value?.busy.value);
const refreshResult = computed(() => pullQueue.value?.notice.value);
const queueError = computed(() => pullQueue.value?.error.value);
const failedPull = computed(() => items.value.find(pr => pr.number === queueError.value?.number));
const failedPullOnPage = computed(() => pageItems.value.some(({ pr }) => pr.number === queueError.value?.number));
function readError(number: number) {
  if (selected.value?.number === number && detailError.value) return detailError.value;
  if (queueError.value?.number === number) return queueError.value.message;
}
function goToPage(index: number) {
  page.value = index;
  if (!branches.selected.value) close();
}
</script>

<template>
  <Teleport defer to="#pr-refresh-status">
    <span v-if="refreshing !== undefined" class="inline-flex items-center gap-1">
      <RefreshCw aria-hidden="true" class="size-3 motion-safe:animate-spin" />
      {{ pullQueue?.enriching.value ? `Loading ${terms.short} counts and ratings…` : typeof refreshing === "number" ? `Refreshing ${terms.short} ${terms.prefix}${refreshing}…` : `Refreshing ${terms.short}s…` }}
    </span>
    <span v-else-if="refreshResult"><template v-if="refreshResult.number">{{ terms.short }} <RepositoryLink :repository="repository" :reference="refreshResult.number" />: </template>{{ refreshResult.text }}</span>
    <span v-if="unreadPull">New comments on your {{ terms.short }}
      <button type="button" class="status-model" :aria-label="`Open ${terms.short} ${terms.prefix}${unreadPull.number} with new comments`" @click="emit('open', unreadPull, true)">{{ terms.prefix }}{{ unreadPull.number }}</button><template v-if="commentUpdates.unread.size > 1"> and {{ commentUpdates.unread.size - 1 }} more</template>.
    </span>
  </Teleport>
  <header class="queue-head">
    <h1>Repository</h1>
    <div class="repo-tools">
      <RepositoryPicker :model-value="repository" :repositories="workspace.connectedRepositories" @update:model-value="workspace.selectRepository" />
      <Button as-child size="icon-sm" variant="ghost"
        ><RouterLink
          to="/setup"
          aria-label="Manage repositories"
          title="Manage repositories"
          ><Plus /></RouterLink
        ></Button
      >
      <RemoveRepositoryButton :url="repository" />
      <Button
        size="icon-sm"
        variant="ghost"
        :aria-label="`Refresh all ${terms.noun}s and selected branches`"
        :title="`Refresh all ${terms.noun}s and selected branches`"
        :disabled="!pullQueue || refreshing !== undefined"
        @click="pullQueue?.refresh()"
        ><RefreshCw :class="{ 'motion-safe:animate-spin': refreshing === 'all' }" /></Button
      >
    </div>
  </header>
  <p v-if="workspace.layoutNotice" class="notice" role="status">{{ workspace.layoutNotice }}</p>
  <p v-if="workspace.repositoryNotice" class="notice" role="alert">{{ workspace.repositoryNotice }}</p>
  <BranchPullSplit>
    <template #branches><BranchSection :controller="branches" @open="name => emit('branch', name)" /></template>
    <h2 id="open-pulls-heading" class="px-3 pt-2 text-sm font-semibold">{{ terms.title }}s</h2>
    <div v-if="pullQueue" class="shrink-0 border-b border-border">
      <ToolbarRoot :aria-label="`${terms.title} list tools`" class="grid grid-cols-2 gap-1 p-1">
        <ToolbarButton v-for="tool in tools" :key="tool.key" as-child>
          <Button type="button" size="xs" :variant="openTool === tool.key ? 'secondary' : 'ghost'"
            :aria-controls="`pull-${tool.key}-options`" :aria-expanded="openTool === tool.key"
            @click="openTool = openTool === tool.key ? undefined : tool.key">
            {{ tool.label }}
            <span v-if="tool.key === 'filter' && activeFilterCount" class="rounded-full bg-sky-100 px-1.5 text-sky-800 tabular-nums dark:bg-sky-950 dark:text-sky-200">
              {{ activeFilterCount }}<span class="sr-only"> active {{ activeFilterCount === 1 ? "filter" : "filters" }}</span>
            </span>
            <ChevronDown aria-hidden="true" :class="{ 'rotate-180': openTool === tool.key }" />
          </Button>
        </ToolbarButton>
      </ToolbarRoot>
      <PullListSort :expanded="openTool === 'sort'" :sort="selection" :saving="savingSort" :error="sortError" @change="setSort" />
      <PullQueueFilters :expanded="openTool === 'filter'" :items="items" :tags="pullQueue.tags.value"
        :saving="pullQueue.savingFilters.value" :error="pullQueue.filterError.value"
        :matches="rows.length" @change="pullQueue.setTags" />
    </div>
    <p v-if="session.status?.mode === 'signed-out'" class="notice">
      Sign in again to read your saved repositories.
      <RouterLink :to="{ path: '/setup', query: { repository } }"
        >Sign in</RouterLink
      >
    </p>
    <template v-else>
      <ReviewProgress v-if="refreshing === 'all' && !items.length" aria-hidden="true"
        class="flex-1 justify-center" :label="`Loading ${terms.noun}s…`" />
      <template v-if="pullQueue">
        <p v-if="!pageItems.length && !queueError && (refreshing === undefined || refreshing === 'poll')" class="flex flex-1 items-center justify-center px-3 py-2 text-center text-xs text-muted-foreground">
          {{ items.length ? `No ${terms.noun}s match these filters.` : `No open ${terms.noun}s.` }}
        </p>
        <ul v-if="pageItems.length || queueError" class="pull-list workspace-scroll">
          <RepositoryErrorCard v-if="queueError && !failedPullOnPage" :title="failedPull?.title ?? `${terms.title}s`" :message="queueError.message"
            :selected="!branches.selected.value && (failedPull ? selected?.number === failedPull.number : !selected)"
            @open="failedPull ? emit('open', failedPull, true) : emit('errorDetails')" />
          <PullQueueRow v-for="{ pr, assessment } in pageItems" :key="pr.number" :pr="pr" :assessment="assessment" :repository="repository"
            :read-error="readError(pr.number)"
            :new-comments="commentUpdates.recent.has(pr.number)"
            :preview="pullQueue.isPreview(pr.number)"
            :selected="!branches.selected.value && selected?.number === pr.number" :state="pullReviews?.states.get(pr.number)"
            :change="pullQueue.badges.value.get(pr.number)" :refreshing="refreshing === pr.number" :refresh-disabled="refreshing !== undefined"
            :commit-phase="commitsByPull.get(pr.number)?.phase" :file-phase="fileReviews?.pullNumber === pr.number ? fileActivity?.phase : undefined"
            @open="emit('open', pr)" @refresh="pullQueue.refresh(pr.number)" @review="pullReviews?.review(pr.number)" @cancel="cancelReview(pr.number)" />
        </ul>
        <div v-if="pageCount > 1" class="pagination">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous page"
            :disabled="page === 1"
            @click="goToPage(page - 1)"
            ><ChevronLeft /></Button
          >
          <span>Page {{ page }}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next page"
            :disabled="page >= pageCount"
            @click="goToPage(page + 1)"
            ><ChevronRight /></Button
          >
        </div>
      </template>
    </template>
  </BranchPullSplit>
</template>
