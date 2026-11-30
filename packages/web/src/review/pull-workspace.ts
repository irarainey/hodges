import type {
  PullReviewResult,
  ReviewedPullDetails,
  ReviewProgress,
  ReviewReport,
} from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import {
  computed,
  onScopeDispose,
  ref,
  shallowReactive,
  shallowRef,
  toRef,
  watch,
} from "vue";
import { useApiClient } from "../api/injection";
import { usePreferences } from "../stores/preferences";
import { useSession } from "../stores/session";
import { useWorkspace } from "../stores/workspace";
import { createCommitReviews } from "./commit-reviews";
import { createFileReviews } from "./file-reviews";
import { createPullQueue } from "./pull-queue";
import { createPullReviews, type PullReviewState } from "./pull-reviews";

export function usePullWorkspace(repository: string) {
  const api = useApiClient();
  const workspace = useWorkspace();
  const session = useSession();
  const preferences = usePreferences();
  const reviewModel = toRef(preferences, "reviewModel");
  const active = computed(() => workspace.selectedRepository === repository);
  const selected = ref<PullSummary>();
  const selectedFile = ref<string>();
  const details = shallowRef<ReviewedPullDetails>();
  const detailError = ref("");
  const pullQueue = shallowRef<ReturnType<typeof createPullQueue>>();
  const pullReviews = shallowRef<ReturnType<typeof createPullReviews>>();
  const fileReviews = shallowRef<ReturnType<typeof createFileReviews>>();
  const commitReviews = shallowRef<ReturnType<typeof createCommitReviews>>();
  const commitsByPull = shallowReactive(
    new Map<number, ReturnType<typeof createCommitReviews>>(),
  );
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
    for (const file of fileReviews.value?.completed.values() ?? [])
      include(file.report);
    return ids;
  });
  let detailVersion = 0;
  let retryLoad: (() => Promise<void>) | undefined;

  function closeFileFor(number: number) {
    if (selected.value?.number === number) selectedFile.value = undefined;
  }

  function commitsFor(number: number, head?: string) {
    let commits = commitsByPull.get(number);
    if (!commits) {
      commits = createCommitReviews(
        api,
        repository,
        number,
        reviewModel,
        preferences.reviewLength,
        () => preferences.concurrentReviews,
        (report) => {
          if (!report.previous) session.reviewModel = report.model;
        },
        () => closeFileFor(number),
      );
      commitsByPull.set(number, commits);
    }
    commits.setHead(head);
    return commits;
  }

  function cancelReview(number: number) {
    pullReviews.value?.cancel(number);
    commitsByPull.get(number)?.cancelAutomatic();
  }

  function clearDetails(keepPullWork = false) {
    ++detailVersion;
    retryLoad = undefined;
    selectedFile.value = undefined;
    if (!keepPullWork && selected.value) {
      pullReviews.value?.cancelAutomatic(selected.value.number);
      commitReviews.value?.cancel();
    }
    fileReviews.value?.dispose();
    fileReviews.value = undefined;
    commitReviews.value = undefined;
    details.value = undefined;
    detailError.value = "";
  }

  function close() {
    clearDetails();
    selected.value = undefined;
  }
  onScopeDispose(close);

  function autoReviewEnabled(state?: PullReviewState) {
    return (
      preferences.autoSummarise &&
      (!state?.outdatedHead || preferences.autoReviewNewHead)
    );
  }

  function maybeAutoReview(refreshOverview = false) {
    const number = selected.value?.number;
    const reviews = pullReviews.value;
    if (!active.value || !details.value || !reviews || number === undefined)
      return;
    const state = reviews.states.get(number);
    if (state?.phase || !autoReviewEnabled(state)) return;
    if (state?.report && !refreshOverview && !state.outdatedHead) {
      if (!state.report.previous) {
        const key = details.value.descriptionKey;
        if (
          key &&
          state.report.coverage?.reviewed &&
          !state.report.descriptionCheck
        )
          void reviews.review(number, "automatic", key);
        if (preferences.autoReviewCommits) commitReviews.value?.reviewMissing();
      }
      return;
    }
    void reviews.review(number, "automatic");
  }

  async function load(
    pr: PullSummary,
    intent: "open" | "refresh" | "new-head",
    manualFile?: string,
  ) {
    clearDetails(intent === "open");
    selected.value = pr;
    const version = detailVersion;
    const reviews = pullReviews.value;
    if (!reviews) return;
    const { number } = pr;
    const listed = pullQueue.value?.items.value.find(
      (item) => item.number === number,
    );
    const { reviewModel: model, reviewLength: length } = preferences;
    try {
      let data: ReviewedPullDetails;
      let restoreCurrent: boolean;
      let restoreCommit: boolean;
      for (let attempt = 1; ; attempt++) {
        const initial = reviews.states.get(number);
        const commit = commitsByPull.get(number)?.current;
        data = await api.getPullDetails(repository, number, model, length);
        if (version !== detailVersion) return;
        const state = reviews.states.get(number);
        const current = commitsByPull.get(number)?.current;
        restoreCurrent =
          !initial?.phase && !state?.phase && state?.run === initial?.run;
        restoreCommit = current === commit;
        // If a queue job just finished, fetch its results instead of restoring
        // a snapshot taken before that job cleared the active ratings.
        if (
          attempt === 2 ||
          (restoreCurrent && restoreCommit) ||
          state?.phase ||
          current?.phase
        )
          break;
      }
      details.value = data;
      if (listed) pullQueue.value?.applyFeedback(listed, data);
      if (restoreCurrent) {
        const report = data.cached?.pull;
        reviews.update(number, {
          report,
          revision: data.revision,
          outdatedHead: data.cached?.outdatedHead,
          level: report?.level,
          partial: !!data.cached?.files.length,
        });
      } else {
        const live = reviews.states.get(number);
        if (live?.report && live.revision !== data.revision)
          reviews.update(number, { report: undefined, level: undefined });
      }
      const cachedModel =
        data.cached?.pull?.model ?? data.cached?.files[0]?.report.model;
      if (cachedModel && model === reviewModel.value)
        session.reviewModel = cachedModel;
      if (data.commits.items.length || data.headCommit) {
        commitReviews.value = commitsFor(number, data.headCommit);
        commitReviews.value.restore(
          data.cached,
          restoreCurrent && restoreCommit,
        );
      }
      if (data.files.items.length) {
        const files = createFileReviews(
          api,
          repository,
          number,
          restoreCurrent ? (data.cached?.files ?? []) : [],
          (report) => {
            reviews.update(number, { partial: true });
            if (report.previous) return;
            session.reviewModel = report.model;
            const state = reviews.states.get(number);
            if (state?.report) {
              reviews.update(number, {
                report: { ...state.report, previous: true },
              });
              if (!state.phase && preferences.autoSummarise) {
                commitReviews.value?.cancelAutomatic();
                maybeAutoReview(true);
              }
            }
          },
          reviewModel,
          length,
          () => ({ concurrency: preferences.concurrentReviews }),
          data.revision,
          (path) => {
            const state = reviews.states.get(number);
            return (
              path !== manualFile &&
              state?.phase !== "queued" &&
              state?.phase !== "files" &&
              autoReviewEnabled(state)
            );
          },
          () => closeFileFor(number),
        );
        fileReviews.value = files;
        for (const event of reviews.states.get(number)?.files?.values() ?? [])
          progressed(number, event);
      }
      if (
        manualFile &&
        data.files.items.some((file) => file.path === manualFile)
      )
        selectedFile.value = manualFile;
      if (intent === "open") maybeAutoReview();
      if (intent === "new-head" && preferences.autoReviewNewHead)
        maybeAutoReview(reviews.states.get(number)?.report?.previous);
    } catch (cause) {
      if (version === detailVersion) {
        retryLoad = () => load(pr, intent, manualFile);
        detailError.value =
          cause instanceof Error
            ? cause.message
            : "Could not load pull request details.";
      }
    }
  }

  function generated(result: PullReviewResult, number: number) {
    if (selected.value?.number === number && details.value) {
      if (
        details.value.revision !== result.revision ||
        ((result.descriptionCheck || result.coverage?.reviewed) &&
          details.value.descriptionKey !== result.descriptionCheck?.key)
      ) {
        void load(selected.value, "refresh");
        return;
      }
      for (const file of result.fileReviews ?? [])
        fileReviews.value?.completed.set(file.path, file);
    }
    if (!result.previous) session.reviewModel = result.model;
    reviewHead(number, result.headCommit, result.revision);
  }

  function reviewHead(number: number, head?: string, revision?: string) {
    if (!preferences.autoReviewCommits || !head) return;
    if (
      selected.value?.number === number &&
      details.value &&
      details.value.revision !== revision
    )
      return;
    commitsFor(number, head).reviewAfterOverview(
      pullReviews.value?.states.get(number)?.model,
    );
  }

  function progressed(number: number, event: ReviewProgress) {
    if (event.kind === "checking-description") {
      reviewHead(number, event.headCommit, event.revision);
      return;
    }
    const files = fileReviews.value;
    if (
      !files ||
      selected.value?.number !== number ||
      details.value?.revision !== event.revision
    )
      return;
    if (event.kind === "file-done") {
      files.completed.set(event.file.path, event.file);
      files.states.delete(event.file.path);
    } else if ("path" in event) {
      if (event.kind === "file-error")
        files.states.set(event.path, { kind: "error", message: event.message });
      else if (event.kind === "file-unavailable") {
        files.markPrevious(event.path);
        files.states.set(event.path, { kind: "unavailable" });
      }
    }
  }

  const account = computed(() =>
    JSON.stringify([
      session.status?.mode,
      session.status?.login,
      session.status?.provider,
      session.status?.model,
      session.githubReconnects,
    ]),
  );
  watch(
    [account, () => preferences.reviewLength, () => preferences.reviewGuidance],
    ([identity, length], [oldIdentity], onCleanup) => {
      if (identity !== oldIdentity) close();
      if (!session.status || session.status.mode === "signed-out") return;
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
        progressed,
        (number, fresh, trigger) => {
          if (trigger === "manual") closeFileFor(number);
          commitsByPull.get(number)?.reset();
          if (fresh && selected.value?.number === number)
            fileReviews.value?.reset();
        },
        (number, revision) =>
          selected.value?.number !== number ||
          !details.value ||
          details.value.revision === revision,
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
            (!running?.phase || running.revision === data.revision)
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
          reviews.cancel(number);
          reviews.states.delete(number);
          commitsByPull.get(number)?.reset();
          if (!current) commitsByPull.delete(number);
          if (selected.value?.number !== number) return;
          if (!current) return close();
          const reviewNewHead =
            change === "New commits" &&
            preferences.autoSummarise &&
            preferences.autoReviewNewHead;
          void load(current, reviewNewHead ? "new-head" : "refresh");
        },
        () =>
          selected.value && {
            ...selected.value,
            descriptionVersion:
              details.value?.descriptionVersion ??
              selected.value.descriptionVersion,
          },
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
          commitsByPull.get(pr.number)?.current.phase);
      reviews.loadPage(keep ? pr.number : undefined);
      if (keep) {
        if (state?.report)
          reviews.update(pr.number, {
            report: { ...state.report, previous: true },
          });
        for (const path of fileReviews.value?.completed.keys() ?? [])
          fileReviews.value?.markPrevious(path);
        commitReviews.value?.markPrevious();
      } else if (pr)
        void load(
          pr,
          reviews === oldReviews && details.value ? "refresh" : "open",
        );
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
  watch(
    () => preferences.autoSummarise,
    (enabled) => {
      if (!enabled) {
        pullReviews.value?.cancelAutomatic();
        for (const commits of commitsByPull.values()) commits.cancelAutomatic();
      } else if (details.value) {
        // Review the displayed details, unless the same preferences save changes their profile.
        const version = detailVersion;
        queueMicrotask(() => {
          if (version === detailVersion) maybeAutoReview();
        });
      }
    },
    { flush: "sync" },
  );
  watch(
    () => preferences.autoReviewCommits,
    (enabled) => {
      if (!enabled) {
        for (const commits of commitsByPull.values()) commits.cancelAutomatic();
      } else if (
        selected.value &&
        pullReviews.value?.states.get(selected.value.number)?.report
      ) {
        const version = detailVersion;
        queueMicrotask(() => {
          if (version === detailVersion) maybeAutoReview();
        });
      }
    },
    { flush: "sync" },
  );

  return {
    repository,
    selected,
    selectedFile,
    details,
    detailError,
    pullQueue,
    pullReviews,
    fileReviews,
    commitReviews,
    currentChatIds,
    commitsByPull,
    cancelReview,
    open: (pr: PullSummary) => load(pr, "open"),
    refreshDetails: (manualFile?: string) =>
      selected.value && load(selected.value, "refresh", manualFile),
    retryDetails: () => retryLoad?.(),
    close,
  };
}
