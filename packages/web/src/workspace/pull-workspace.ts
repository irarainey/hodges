import type { PullReviewResult, ReviewReport } from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import {
  computed,
  onScopeDispose,
  shallowReactive,
  shallowRef,
  toRef,
  watch,
} from "vue";
import { useSession } from "../account/session";
import { webPullActivity } from "../api/activity";
import { useApiClient } from "../api/injection";
import { useBranchWorkspace } from "../branches/branch-workspace";
import { usePreferences } from "../preferences/preferences";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { conversationTitles } from "../review/chat/conversation-titles";
import { useFileRiskFilter } from "../review/files/file-risk-filter";
import { createPullReviews } from "../review/overview/pull-reviews";
import { createCommentUpdates } from "../review/queue/comment-updates";
import { usePullListSort } from "../review/queue/list-sort";
import { createPullQueue } from "../review/queue/pull-queue";
import { queueAssessment } from "../review/queue/queue-assessments";
import { useSelectedPull } from "./selected-pull";
import { openingTabBadges } from "./tab-badges";
import { useWorkspace } from "./workspace";

export type PullWorkspaceController = ReturnType<typeof usePullWorkspace>;

export function usePullWorkspace(repository: string) {
  const api = useApiClient();
  const workspace = useWorkspace();
  const profile = useWorkspaceProfile();
  const session = useSession();
  const preferences = usePreferences();
  const reviewModel = toRef(preferences, "reviewModel");
  const active = computed(() => workspace.selectedRepository === repository);
  const branches = useBranchWorkspace(
    repository,
    computed(
      () => active.value && session.connected && !workspace.clearingReviewData,
    ),
  );
  const pullQueue = shallowRef<ReturnType<typeof createPullQueue>>();
  const pullReviews = shallowRef<ReturnType<typeof createPullReviews>>();
  const pullVisible = computed(
    () =>
      active.value &&
      !branches.selected.value &&
      (!workspace.narrow || !workspace.mobileQueueVisible),
  );
  const pane = useSelectedPull(repository, pullVisible, pullQueue, pullReviews);
  const {
    selected,
    selectedFile,
    details,
    detailError,
    fileReviews,
    commitReviews,
    commitsByPull,
    load,
    close,
    closeFileFor,
  } = pane;
  const openPull = computed(() =>
    pullVisible.value ? selected.value?.number : undefined,
  );
  const commentUpdates = createCommentUpdates(() => openPull.value);
  const fileRiskFilter = useFileRiskFilter(
    repository,
    () => selected.value?.number,
  );
  watch(
    openPull,
    (number) => {
      if (number !== undefined) commentUpdates.unread.delete(number);
    },
    { flush: "sync" },
  );
  onScopeDispose(commentUpdates.clear);
  const listSort = usePullListSort(
    () => pullQueue.value?.filteredItems.value ?? [],
    (pr) =>
      queueAssessment(
        pr,
        pullReviews.value?.states.get(pr.number),
        selected.value?.number === pr.number && !!details.value,
      ),
    {
      read: () => profile.settings.pullSorts[repository],
      save: (sort) =>
        profile.update({ repositorySort: { url: repository, sort } }),
    },
  );
  const collapsedByPull = shallowReactive(new Map<number, string[]>());
  const collapsedFileGroups = computed({
    get: () =>
      (selected.value && collapsedByPull.get(selected.value.number)) ?? [],
    set(groups: string[]) {
      if (!selected.value) return;
      const finish = webPullActivity(
        "toggleFileGroup",
        repository,
        selected.value.number,
      );
      if (groups.length) collapsedByPull.set(selected.value.number, groups);
      else collapsedByPull.delete(selected.value.number);
      finish("completed");
    },
  });
  const currentChatIds = computed(() => {
    const data = details.value;
    if (!selected.value || !data) return;
    const ids = new Set<string>();
    const include = (report?: ReviewReport) => {
      if (report?.chatId && !report.previous) ids.add(report.chatId);
    };
    const pull = pullReviews.value?.states.get(selected.value.number);
    if (pull && !pull.outdatedHead && pull.revision === data.revision)
      include(pull.report);
    if (commitReviews.value?.head === data.headCommit)
      include(commitReviews.value?.current.report);
    const files = fileReviews.value;
    if (files)
      for (const path of files.completed.keys()) {
        const id = files.currentChatId(path);
        if (id) ids.add(id);
      }
    return ids;
  });
  function generated(
    result: PullReviewResult,
    number: number,
    scope: "whole" | "overview",
  ) {
    if (selected.value?.number === number && details.value) {
      if (
        details.value.revision !== result.revision ||
        ((result.descriptionCheck ||
          (scope === "whole" && result.coverage?.reviewed)) &&
          details.value.descriptionKey !== result.descriptionCheck?.key)
      ) {
        void load(selected.value, "refresh");
        return;
      }
      for (const file of result.fileReviews ?? [])
        fileReviews.value?.completed.set(file.path, file);
    }
    if (!result.previous) session.reviewModel = result.model;
  }
  const account = computed(() =>
    JSON.stringify([
      session.status?.mode,
      session.connected,
      session.status?.login,
      session.status?.provider,
      session.status?.model,
      session.githubReconnects,
    ]),
  );
  watch(
    [
      account,
      () => preferences.reviewLength,
      () => preferences.reviewGuidance,
      () => workspace.clearingReviewData,
      () => profile.settings.repositoryPreferences[repository]?.reviewGuidance,
    ],
    ([identity, length, , clearing], [oldIdentity], onCleanup) => {
      if (clearing || identity !== oldIdentity) {
        branches.reset();
        commentUpdates.clear();
        collapsedByPull.clear();
        close();
      }
      if (clearing || !session.connected) return;
      const reviews = createPullReviews(
        api,
        repository,
        reviewModel,
        generated,
        length,
        (number) => ({
          concurrency: preferences.concurrentReviews,
          snapshot:
            selected.value?.number === number
              ? details.value?.snapshot
              : undefined,
        }),
        (number, event) => {
          if (selected.value?.number === number)
            fileReviews.value?.progressed(event);
        },
        (number, fresh, trigger) => {
          collapsedByPull.delete(number);
          if (trigger === "manual") closeFileFor(number);
          commitsByPull.get(number)?.reset();
          if (fresh && selected.value?.number === number)
            fileReviews.value?.reset();
        },
        (number, revision) =>
          selected.value?.number !== number ||
          !details.value ||
          details.value.revision === revision,
        (number, signal) =>
          selected.value?.number === number
            ? load(selected.value, "sync", undefined, signal)
            : undefined,
      );
      pullReviews.value = reviews;
      onCleanup(() => {
        reviews.dispose();
        for (const commits of commitsByPull.values()) commits.cancel();
        commitsByPull.clear();
        pullReviews.value = undefined;
      });
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    [pullReviews, reviewModel],
    ([reviews, model], [oldReviews], onCleanup) => {
      if (!reviews) return;
      const list = createPullQueue(
        api,
        repository,
        model,
        preferences.reviewLength,
        (number, current, change) => {
          const data =
            selected.value?.number === number ? details.value : undefined;
          const running = reviews.states.get(number);
          if (
            current &&
            data &&
            change === "New commits" &&
            current.headCommit === data.headCommit &&
            (!running?.phase ||
              !running.revision ||
              running.revision === data.revision)
          ) {
            // Opening details can already have picked up the push. Don't cancel
            // work on that revision just because the queue has now caught up.
            if (
              current.version === data.version &&
              current.title === data.title &&
              (!current.descriptionVersion ||
                current.descriptionVersion === data.descriptionVersion)
            ) {
              selected.value = current;
              return;
            }
            change = "Updated";
          }
          if (
            current &&
            change === "Updated" &&
            (running?.phase ||
              (data &&
                (fileReviews.value?.activity.value ||
                  commitReviews.value?.phase)))
          ) {
            // Wording and comparison changes look alike in the list.
            if (selected.value?.number === number) void load(current, "sync");
            return;
          }
          reviews.cancel(number);
          reviews.states.delete(number);
          if (current && change === "Updated" && running?.fileFailures)
            reviews.update(number, { fileFailures: running.fileFailures });
          commitsByPull.get(number)?.reset();
          if (!current) commitsByPull.delete(number);
          if (selected.value?.number !== number) return;
          if (!current) return close();
          const reviewPush =
            change === "New commits" &&
            (!pullVisible.value ||
              (preferences.autoSummarise && preferences.autoReviewNewHead));
          void load(current, reviewPush ? "new-head" : "refresh");
        },
        {
          read: () => profile.settings.pullFilters[repository] ?? [],
          save: (tags) =>
            profile.update({ repositoryFilters: { url: repository, tags } }),
        },
        () =>
          selected.value && {
            ...selected.value,
            descriptionVersion:
              details.value?.descriptionVersion ??
              selected.value.descriptionVersion,
          },
        (number) => reviews.states.get(number),
        commentUpdates,
        branches.refreshHeads,
      );
      pullQueue.value = list;
      onCleanup(() => {
        list.dispose();
        pullQueue.value = undefined;
      });
      if (active.value) void list.refresh();
      const pr = selected.value;
      const state = pr && reviews.states.get(pr.number);
      // Reload cached ratings for the new model, but never tear down a live review to do it.
      const keep =
        reviews === oldReviews &&
        pr &&
        (state?.phase ||
          fileReviews.value?.activity.value ||
          commitsByPull.get(pr.number)?.phase);
      reviews.loadPage(keep ? pr.number : undefined);
      if (keep) {
        if (state?.report)
          reviews.update(pr.number, {
            report: { ...state.report, previous: true },
          });
        for (const path of fileReviews.value?.completed.keys() ?? [])
          fileReviews.value?.markPrevious(path);
        commitReviews.value?.markPrevious();
      } else if (pr) void load(pr, details.value ? "refresh" : "open");
    },
    { immediate: true, flush: "sync" },
  );
  watch(active, (visible) => {
    if (visible) void pullQueue.value?.refresh();
    else fileReviews.value?.preload([]);
  });
  watch(
    [
      () =>
        active.value && preferences.autoRefreshPulls
          ? pullQueue.value
          : undefined,
      () => preferences.pullRefreshMinutes,
    ],
    ([queue, minutes], _, onCleanup) => {
      if (!queue) return;
      const polling = new AbortController();
      const timer = setInterval(() => {
        if (!queue.error.value?.reconnect)
          void queue.refresh(undefined, polling.signal);
      }, minutes * 60_000);
      onCleanup(() => {
        clearInterval(timer);
        polling.abort();
      });
    },
    { immediate: true, flush: "sync" },
  );
  watch(() => preferences.autoSummarise, pane.setAutomatic, { flush: "sync" });
  return {
    repository,
    branches,
    chatTitles: conversationTitles(api, repository),
    selected,
    selectedFile,
    collapsedFileGroups,
    fileRiskFilter,
    details,
    description: pane.description,
    openingBadges: computed(() => {
      const pr = selected.value;
      if (!pr || details.value || detailError.value) return;
      return (
        pane.badgePreview.value ??
        pane.description.value ??
        openingTabBadges(
          pullQueue.value?.items.value.find(
            (item) => item.number === pr.number,
          ) ?? pr,
          pullReviews.value?.states.get(pr.number)?.tabBadges,
        )
      );
    }),
    detailError,
    pullQueue,
    listSort,
    commentUpdates,
    pullReviews,
    fileReviews,
    commitReviews,
    currentChatIds,
    commitsByPull,
    cancelReview: (number: number) => pullReviews.value?.cancel(number),
    open(pr: PullSummary) {
      branches.picker.close();
      const resume =
        branches.selected.value && selected.value?.number === pr.number;
      branches.close();
      if (!resume) return load(pr, "open");
    },
    refreshDetails: (manualFile?: string) =>
      selected.value && load(selected.value, "refresh", manualFile),
    retryDetails: pane.retryDetails,
    close,
  };
}
