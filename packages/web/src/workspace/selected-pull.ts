import type { ReviewedPullDetails } from "@workspace/core/contracts";
import {
  outdatedReviewHead,
  type PullSummary,
} from "@workspace/core/repositories";
import {
  type ComputedRef,
  onScopeDispose,
  ref,
  type ShallowRef,
  shallowReactive,
  shallowRef,
  toRef,
  watch,
} from "vue";
import { useSession } from "../account/session";
import { useApiClient } from "../api/injection";
import { usePreferences } from "../preferences/preferences";
import { createCommitReviews } from "../review/commits/commit-reviews";
import { createFileReviews } from "../review/files/file-reviews";
import {
  type createPullReviews,
  type PullReviewState,
  reviewableDescriptionKey,
} from "../review/overview/pull-reviews";
import type { createPullQueue } from "../review/queue/pull-queue";
import { rememberTabBadges } from "./tab-badges";
import {
  invalidatedReview,
  useOpeningPreview,
  useVisibleDetailRead,
} from "./visible-detail-read";

type DetailIntent = "open" | "refresh" | "new-head" | "sync";

export function useSelectedPull(
  repository: string,
  visible: ComputedRef<boolean>,
  pullQueue: ShallowRef<ReturnType<typeof createPullQueue> | undefined>,
  pullReviews: ShallowRef<ReturnType<typeof createPullReviews> | undefined>,
) {
  const api = useApiClient();
  const session = useSession();
  const preferences = usePreferences();
  const reviewModel = toRef(preferences, "reviewModel");
  const selected = ref<PullSummary>();
  const selectedFile = ref<string>();
  const displayRead = useVisibleDetailRead(visible);
  const preview = useOpeningPreview();
  const details = shallowRef<ReviewedPullDetails>();
  const detailError = ref("");
  const fileReviews = shallowRef<ReturnType<typeof createFileReviews>>();
  const commitReviews = shallowRef<ReturnType<typeof createCommitReviews>>();
  const commitsByPull = shallowReactive(
    new Map<number, ReturnType<typeof createCommitReviews>>(),
  );
  const automaticRequested = ref(false);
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
  function clearDetails(keepPullWork = false) {
    rememberTabBadges(
      pullReviews.value,
      selected.value,
      details.value,
      fileReviews.value?.completed,
      commitReviews.value?.current.report?.level,
    );
    automaticRequested.value = false;
    displayRead.clear();
    preview.clear();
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
      visible.value &&
      preferences.autoSummarise &&
      (!state?.outdatedHead || preferences.autoReviewNewHead)
    );
  }

  function maybeAutoReview(refreshOverview = false) {
    const number = selected.value?.number;
    const reviews = pullReviews.value;
    if (!details.value || !reviews || number === undefined) return;
    const state = reviews.states.get(number);
    if (state?.phase || !autoReviewEnabled(state)) return;
    if (state?.report && !refreshOverview && !state.outdatedHead) {
      maybeCheckDescription();
      return;
    }
    void reviews.review(number, "automatic");
  }

  function maybeCheckDescription() {
    const number = selected.value?.number;
    const reviews = pullReviews.value;
    if (
      !visible.value ||
      !preferences.autoSummarise ||
      !preferences.autoReviewDescription ||
      number === undefined ||
      !reviews
    )
      return;
    const state = reviews.states.get(number);
    const key = reviewableDescriptionKey(state, details.value?.descriptionKey);
    if (key && !state?.phase && state?.report?.descriptionCheck?.key !== key)
      void reviews.review(number, "automatic", { descriptionKey: key });
  }

  async function load(
    pr: PullSummary,
    intent: DetailIntent,
    manualFile?: string,
    reviewSignal?: AbortSignal,
  ) {
    const previousDetails =
      selected.value?.number === pr.number ? details.value : undefined;
    if (intent !== "sync" || !previousDetails)
      clearDetails(
        intent === "open" ||
          intent === "sync" ||
          pullReviews.value?.states.get(pr.number)?.phase === "description",
      );
    selected.value = pr;
    await displayRead.start((signal) =>
      readDetails(
        pr,
        intent,
        manualFile,
        previousDetails,
        reviewSignal ? AbortSignal.any([signal, reviewSignal]) : signal,
      ),
    );
  }

  async function readDetails(
    pr: PullSummary,
    intent: DetailIntent,
    manualFile: string | undefined,
    previousDetails: ReviewedPullDetails | undefined,
    signal: AbortSignal,
  ) {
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
        const keepDisplayed = intent === "sync" && !!previousDetails;
        if (!keepDisplayed) preview.clear();
        const initial = reviews.states.get(number);
        const commit = commitsByPull.get(number)?.states;
        data = await api.getPullDetails(
          repository,
          number,
          model,
          length,
          signal,
          (value) => {
            if (!signal.aborted && !keepDisplayed) preview.receive(value);
          },
        );
        if (signal.aborted) return;
        const state = reviews.states.get(number);
        const commits = commitsByPull.get(number);
        const current = commits?.states;
        if (
          invalidatedReview(
            state,
            data,
            intent === "sync" ? previousDetails?.revision : undefined,
          )
        ) {
          if (
            attempt === 1 &&
            (initial?.run !== state?.run ||
              initial?.revision !== state?.revision)
          )
            continue;
          reviews.cancel(number);
          restoreCurrent = true;
          restoreCommit = current === commit;
          break;
        }
        restoreCurrent =
          !initial?.phase && !state?.phase && state?.run === initial?.run;
        restoreCommit = current === commit;
        // If a queue job just finished, fetch its results instead of restoring
        // a snapshot taken before that job cleared the active ratings.
        if (
          attempt === 2 ||
          (restoreCurrent && restoreCommit) ||
          state?.phase ||
          commits?.phase
        )
          break;
      }
      const keepFileWork =
        intent === "sync" &&
        !!data.revision &&
        previousDetails?.revision === data.revision &&
        !!fileReviews.value?.activity.value;
      if (intent === "sync" && !keepFileWork) {
        fileReviews.value?.dispose();
        fileReviews.value = undefined;
      }
      if (
        intent === "sync" &&
        (keepFileWork || previousDetails?.revision !== data.revision)
      )
        selectedFile.value = undefined;
      details.value = data;
      preview.receive({ title: data.title, description: data.description });
      if (listed) pullQueue.value?.applyFeedback(listed, data);
      if (restoreCurrent) {
        const report = data.cached?.pull;
        reviews.update(number, {
          report,
          revision: data.revision,
          outdatedHead: data.cached?.outdatedHead,
          level: report?.level,
          partial: !!data.cached?.files.length,
          descriptionError: undefined,
          overviewError: undefined,
        });
      } else {
        const live = reviews.states.get(number);
        if (live?.report && live.revision !== data.revision)
          reviews.update(number, { report: undefined, level: undefined });
        else if (live?.phase && !live.report && data.cached?.outdatedHead)
          reviews.update(number, { outdatedHead: data.cached.outdatedHead });
      }
      const cachedModel =
        data.cached?.pull?.model ?? data.cached?.files[0]?.report.model;
      const live = reviews.states.get(number);
      const restoreFiles =
        restoreCurrent ||
        (live?.overviewOnly && live.revision === data.revision) ||
        (live?.phase === "description" &&
          live.revision === data.revision &&
          !live.report?.previous);
      if (keepFileWork) fileReviews.value?.restore(data.cached?.files ?? []);
      const failures = data.revision
        ? reviews.fileFailuresFor(number)
        : undefined;
      if (restoreFiles) failures?.restore(data);
      if (cachedModel && model === reviewModel.value)
        session.reviewModel = cachedModel;
      if (data.commits.items.length || data.headCommit) {
        commitReviews.value = commitsFor(number, data.headCommit);
        commitReviews.value.restore(data.cached, restoreFiles && restoreCommit);
      }
      if (data.files.items.length && !keepFileWork) {
        const files = createFileReviews(
          api,
          repository,
          number,
          restoreFiles ? (data.cached?.files ?? []) : [],
          (report, overviewCurrent) => {
            if (outdatedReviewHead(report.reviewedHead, data.headCommit)) {
              // A new push can leave this file's fingerprint unchanged.
              void load(pr, "new-head", selectedFile.value);
              return;
            }
            reviews.update(number, { partial: true });
            if (report.previous) return;
            session.reviewModel = report.model;
            const state = reviews.states.get(number);
            if (state?.report && !state.report.previous && !overviewCurrent) {
              reviews.update(number, {
                report: { ...state.report, previous: true },
              });
            }
          },
          reviewModel,
          length,
          () => ({ concurrency: preferences.concurrentReviews }),
          data,
          (path) => {
            const state = reviews.states.get(number);
            return (
              path !== manualFile &&
              state?.phase !== "queued" &&
              state?.phase !== "files" &&
              autoReviewEnabled(state)
            );
          },
          failures,
        );
        fileReviews.value = files;
      }
      for (const event of reviews.states.get(number)?.files?.values() ?? [])
        fileReviews.value?.progressed(event);
      if (
        manualFile &&
        data.files.items.some((file) => file.path === manualFile)
      )
        selectedFile.value = manualFile;
      if (
        intent === "open" ||
        (intent === "refresh" &&
          data.cached?.outdatedHead &&
          previousDetails?.headCommit !== data.headCommit)
      )
        maybeAutoReview();
      else if (
        (intent === "refresh" || intent === "sync") &&
        previousDetails?.descriptionKey !== data.descriptionKey
      )
        maybeCheckDescription();
      if (intent === "new-head" && preferences.autoReviewNewHead)
        maybeAutoReview(reviews.states.get(number)?.report?.previous);
    } catch (cause) {
      if (!signal.aborted) {
        if (intent === "sync") clearDetails(true);
        reviews.update(number, { tabBadges: undefined });
        preview.failed(cause);
        retryLoad = () => load(pr, intent, manualFile);
        detailError.value =
          cause instanceof Error
            ? cause.message
            : "Could not load details for the selected change.";
      }
    }
  }
  function setAutomatic(enabled: boolean) {
    automaticRequested.value = enabled && !!details.value;
    if (!enabled) pullReviews.value?.cancelAutomatic();
  }
  // Apply the saved preferences together, only when these details are displayed.
  watch([automaticRequested, visible], ([requested, displayed]) => {
    if (!requested || !displayed) return;
    automaticRequested.value = false;
    maybeAutoReview();
  });
  return {
    selected,
    selectedFile,
    description: preview.description,
    badgePreview: preview.badgePreview,
    details,
    detailError,
    fileReviews,
    commitReviews,
    commitsByPull,
    load,
    close,
    closeFileFor,
    setAutomatic,
    retryDetails: () => retryLoad?.(),
  };
}
