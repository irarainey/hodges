import type {
  PullReviewResult,
  ReviewedPullDetails,
  ReviewProgress,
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
import { createPullReviews } from "./pull-reviews";

export function usePullWorkspace() {
  const api = useApiClient();
  const workspace = useWorkspace();
  const session = useSession();
  const preferences = usePreferences();
  const repository = ref(workspace.repositories[0]);
  const selected = toRef(workspace, "selectedPull");
  const details = shallowRef<ReviewedPullDetails>();
  const detailError = ref("");
  const pullQueue = shallowRef<ReturnType<typeof createPullQueue>>();
  const pullReviews = shallowRef<ReturnType<typeof createPullReviews>>();
  const fileReviews = shallowRef<ReturnType<typeof createFileReviews>>();
  const commitReviews = shallowRef<ReturnType<typeof createCommitReviews>>();
  const commitsByPull = shallowReactive(
    new Map<number, ReturnType<typeof createCommitReviews>>(),
  );
  let detailVersion = 0;
  let cancelAuto: (() => void) | undefined;

  function commitsFor(number: number, ids: readonly string[]) {
    let commits = commitsByPull.get(number);
    if (!commits) {
      commits = createCommitReviews(
        api,
        repository.value,
        number,
        preferences.reviewModel,
        preferences.reviewLength,
        () => preferences.concurrentReviews,
        (report) => {
          session.reviewModel = report.model;
          pullReviews.value?.update(number, { partial: true });
        },
      );
      commitsByPull.set(number, commits);
    }
    commits.setListed(ids);
    return commits;
  }

  function cancelReview(number: number) {
    pullReviews.value?.cancel(number);
    commitsByPull.get(number)?.cancelAutomatic();
  }

  function clearDetails() {
    ++detailVersion;
    cancelAuto?.();
    cancelAuto = undefined;
    fileReviews.value?.dispose();
    fileReviews.value = undefined;
    commitReviews.value?.dispose();
    commitReviews.value = undefined;
    details.value = undefined;
    detailError.value = "";
  }

  function close() {
    clearDetails();
    selected.value = undefined;
  }
  onScopeDispose(close);

  function maybeAutoReview(refreshOverview = false) {
    const number = selected.value?.number;
    const reviews = pullReviews.value;
    if (
      !preferences.autoSummarise ||
      !details.value ||
      !reviews ||
      number === undefined
    )
      return;
    const state = reviews.states.get(number);
    if (state?.phase) return;
    if (state?.report && !refreshOverview) {
      if (preferences.autoReviewCommits) commitReviews.value?.reviewMissing();
      return;
    }
    const request = new AbortController();
    cancelAuto = () => reviews.cancel(number, request);
    void reviews.review(number, request);
  }

  async function load(pr: PullSummary, intent: "open" | "refresh") {
    clearDetails();
    selected.value = pr;
    const version = detailVersion;
    const reviews = pullReviews.value;
    if (!reviews) return;
    const url = repository.value;
    const { number } = pr;
    const { reviewModel: model, reviewLength: length } = preferences;
    const previous = reviews.states.get(number)?.report;
    try {
      const data = await api.getPullDetails(url, number, model, length);
      if (version !== detailVersion) return;
      details.value = data;
      // A manual review can finish while the cached details are in flight.
      if (reviews.states.get(number)?.report === previous) {
        const report = data.cached?.pull;
        reviews.update(number, {
          report,
          level: report?.level,
          partial: !!(
            data.cached?.files.length ||
            data.cached?.commits?.some((c) => c.report)
          ),
        });
      }
      const cachedModel =
        data.cached?.pull?.model ?? data.cached?.files[0]?.report.model;
      if (cachedModel) session.reviewModel = cachedModel;
      if (data.commits.items.length) {
        commitReviews.value = commitsFor(
          number,
          data.commits.items.map(({ id }) => id),
        );
        for (const { id, report, error } of data.cached?.commits ?? []) {
          const current = commitReviews.value.states.get(id);
          if (error) {
            commitReviews.value.cancel(id);
            commitReviews.value.states.set(id, { error });
          } else if (!current?.phase && !current?.report)
            commitReviews.value.states.set(id, { report });
        }
      }
      if (data.files.items.length) {
        const files = createFileReviews(
          api,
          url,
          number,
          data.cached?.files ?? [],
          (report) => {
            session.reviewModel = report.model;
            reviews.update(number, { partial: true });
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
          model,
          length,
          () => ({ concurrency: preferences.concurrentReviews }),
        );
        fileReviews.value = files;
        for (const event of reviews.states.get(number)?.files?.values() ?? [])
          progressed(number, event);
      }
      if (intent === "open") maybeAutoReview();
    } catch (cause) {
      if (version === detailVersion) {
        detailError.value =
          cause instanceof Error
            ? cause.message
            : "Could not load pull request details.";
      }
    }
  }

  function generated(result: PullReviewResult, number: number) {
    session.reviewModel = result.model;
    if (selected.value?.number === number && details.value) {
      if (details.value.revision !== result.revision) return;
      for (const file of result.fileReviews ?? [])
        fileReviews.value?.completed.set(file.path, file);
    }
    // The completed snapshot also supplies the commits for a review started in the queue.
    if (preferences.autoReviewCommits && result.commitIds?.length)
      commitsFor(number, result.commitIds).reviewMissing(
        result.cachedCommitIds ?? [],
      );
  }

  function progressed(number: number, event: ReviewProgress) {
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

  watch(
    () => workspace.repositories,
    (urls) => {
      if (urls.length && !urls.includes(repository.value))
        repository.value = urls[0];
    },
  );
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
    [
      repository,
      account,
      () => preferences.reviewModel,
      () => preferences.reviewLength,
    ],
    ([url, identity, model, length], [oldUrl, oldIdentity], onCleanup) => {
      if (url !== oldUrl || identity !== oldIdentity) close();
      if (!session.status || session.status.mode === "signed-out") return;
      const reviews = createPullReviews(
        api,
        url,
        model,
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
      );
      const list = createPullQueue(
        api,
        url,
        model,
        length,
        (number, current) => {
          reviews.cancel(number);
          reviews.states.delete(number);
          commitsByPull.get(number)?.dispose();
          if (!current) commitsByPull.delete(number);
          if (selected.value?.number !== number) return;
          if (current) void load(current, "refresh");
          else close();
        },
      );
      pullReviews.value = reviews;
      pullQueue.value = list;
      onCleanup(() => {
        list.dispose();
        reviews.dispose();
        for (const commits of commitsByPull.values()) commits.dispose();
        commitsByPull.clear();
        pullQueue.value = undefined;
        pullReviews.value = undefined;
      });
      void list.refresh();
      if (selected.value) void load(selected.value, "open");
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    () => preferences.autoSummarise,
    (enabled) => {
      if (!enabled) {
        cancelAuto?.();
        commitReviews.value?.cancelAutomatic();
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
    details,
    detailError,
    pullQueue,
    pullReviews,
    fileReviews,
    commitReviews,
    commitsByPull,
    cancelReview,
    open: (pr: PullSummary) => load(pr, "open"),
    close,
  };
}
