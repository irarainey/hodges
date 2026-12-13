import type {
  BranchComparison,
  CachedFileReport,
  ReviewProgress,
} from "@workspace/core/contracts";
import {
  type ComputedRef,
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from "vue";
import { webActivity } from "../api/activity";
import { useApiClient } from "../api/injection";
import { usePreferences } from "../preferences/preferences";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { compactReviewActivity } from "../review/overview/activity-label";
import { useVisibleDetailRead } from "../workspace/visible-detail-read";
import { createBranchPicker } from "./branch-picker";
import { createBranchReviews } from "./branch-reviews";
import { createBranchUpdates } from "./branch-updates";

export type BranchWorkspace = ReturnType<typeof useBranchWorkspace>;

export function useBranchWorkspace(
  repository: string,
  active: ComputedRef<boolean>,
) {
  const api = useApiClient();
  const profile = useWorkspaceProfile();
  const preferences = usePreferences();
  const available = active;
  const configuredBase = computed(
    () => profile.settings.repositoryPreferences[repository]?.defaultBranch,
  );
  const names = computed(() =>
    (profile.settings.selectedBranches[repository] ?? []).filter(
      (name) => name !== configuredBase.value,
    ),
  );
  const defaultBranch = ref<string>();
  const picker = createBranchPicker(api, repository, available, defaultBranch);
  const selected = ref<string>();
  const saving = ref(false);
  const saveError = ref("");
  const reading = ref(false);
  const comparison = shallowRef<BranchComparison>();
  const readError = ref("");
  const notice = ref("");
  const read = useVisibleDetailRead(available);
  const jobs = createBranchReviews(
    api,
    repository,
    preferences,
    (data, message) => {
      if (
        selected.value !== data.branch ||
        (comparison.value && comparison.value.revision !== data.revision)
      )
        return;
      comparison.value = undefined;
      readError.value = message;
    },
  );
  const reviewNewCommits = () =>
    profile.ready && preferences.autoSummarise && preferences.autoReviewNewHead;
  async function compare(branch: string, signal: AbortSignal) {
    const data = await api.getBranchComparison(
      repository,
      branch,
      signal,
      preferences.reviewModel,
      preferences.reviewLength,
    );
    if (data.branch !== branch)
      throw new Error(
        "The comparison is for another branch. Refresh to try again.",
      );
    return data;
  }
  const updates = createBranchUpdates({
    available: () => available.value,
    reading: (name) => selected.value === name && reading.value,
    head: (name, signal) => api.getBranchHead(repository, name, signal),
    invalidate(name) {
      jobs.forget(name);
      if (selected.value !== name) return;
      comparison.value = undefined;
      readError.value = "";
      notice.value = "";
    },
    async refreshComparison(name, signal, expectedHead): Promise<void> {
      if (
        expectedHead !== undefined &&
        selected.value !== name &&
        !reviewNewCommits()
      )
        return;
      const data = await compare(name, signal);
      if (signal.aborted) return;
      if (expectedHead !== undefined && data.head !== expectedHead) {
        // A second push can land between the ref check and the comparison.
        // Admit that comparison only if another cheap read confirms its head.
        const latest = await api.getBranchHead(repository, name, signal);
        if (signal.aborted) return;
        if (data.head !== latest)
          throw new Error(
            "The branch moved during refresh. Refresh again to check its latest commit.",
          );
      }
      const newHead = updates.compared(data);
      const state = jobs.open(data, newHead);
      if (selected.value === name) comparison.value = data;
      defaultBranch.value = data.defaultBranch;
      if (newHead && reviewNewCommits() && !state.review)
        void jobs.review(data, false, true);
    },
  });
  const current = computed(
    () => comparison.value && jobs.states.get(comparison.value.branch),
  );
  const review = computed(() => current.value?.review);
  const error = computed(
    () =>
      readError.value ||
      current.value?.error ||
      (selected.value && updates.tracked.get(selected.value)?.error) ||
      "",
  );
  const emptyFiles = new Map<string, CachedFileReport>();
  const emptyEvents = new Map<string, ReviewProgress>();
  let generation = 0;

  async function save(name: string, action: "add" | "remove") {
    if (!available.value || saving.value) return;
    if (
      action === "add"
        ? names.value.includes(name) || !picker.names.value.includes(name)
        : !names.value.includes(name)
    )
      return;
    const version = generation;
    const finish = webActivity(
      action === "add" ? "selectBranch" : "removeBranch",
    );
    saving.value = true;
    saveError.value = "";
    try {
      await profile.update({
        selectedBranch: { url: repository, name, action },
      });
      if (action === "add" && generation === version) picker.close();
      finish("completed");
    } catch (cause) {
      finish("failed", undefined, cause);
      if (generation === version)
        saveError.value =
          cause instanceof Error
            ? cause.message
            : "Could not save your branch selection.";
    } finally {
      if (generation === version) saving.value = false;
    }
  }
  function close() {
    read.clear();
    selected.value = undefined;
    comparison.value = undefined;
    reading.value = false;
    readError.value = "";
    notice.value = "";
  }
  function load(intent: "open" | "review" | "refresh" | "settings") {
    const branch = selected.value;
    if (!branch) return;
    updates.cancel(branch);
    const previous = jobs.states.get(branch);
    const busy = previous?.job;
    comparison.value = undefined;
    readError.value = "";
    notice.value = "";
    reading.value = true;
    return read.start(async (signal) => {
      try {
        const result = await compare(branch, signal);
        if (signal.aborted) return;
        // A live review can reject this very revision while the pane is
        // loading it. Only a different comparison supersedes that failure.
        if (
          busy &&
          previous.revision === result.revision &&
          jobs.states.get(branch) !== previous
        )
          return;
        const newHead = updates.compared(result);
        const state =
          busy && previous.revision === result.revision
            ? previous
            : jobs.open(result, newHead);
        comparison.value = result;
        readError.value = "";
        defaultBranch.value = result.defaultBranch;
        if (intent === "review") void startReview();
        else if (
          intent !== "settings" &&
          (intent === "open" || newHead) &&
          !state.review
        )
          void maybeAutoReview();
      } catch (cause) {
        if (!signal.aborted)
          readError.value =
            cause instanceof Error
              ? cause.message
              : "Could not load the branch comparison.";
      } finally {
        if (!signal.aborted) reading.value = false;
      }
    });
  }
  function open(branch: string, intent: "open" | "review" = "open") {
    if (!available.value || !names.value.includes(branch)) return;
    picker.close();
    if (intent === "review" && jobs.states.get(branch)?.job) return;
    if (selected.value === branch) {
      if (intent === "open" || reading.value) return;
    } else {
      close();
      selected.value = branch;
    }
    return load(intent);
  }
  function maybeAutoReview() {
    if (
      profile.ready &&
      preferences.autoSummarise &&
      !review.value &&
      (!current.value?.newHead || preferences.autoReviewNewHead)
    )
      return startReview(false, true);
  }
  function startReview(overviewOnly = false, automatic = false) {
    const data = comparison.value;
    if (!available.value || !data) return;
    notice.value = "";
    return jobs.review(data, overviewOnly, automatic);
  }
  function cancel() {
    if (reading.value) {
      read.clear();
      reading.value = false;
      notice.value = "Comparison cancelled.";
    } else if (current.value?.job) jobs.cancel(current.value);
  }
  function reset() {
    generation++;
    saving.value = false;
    saveError.value = "";
    picker.close();
    updates.reset();
    jobs.clear();
    defaultBranch.value = undefined;
    close();
  }
  function card(name: string) {
    const active = name === selected.value;
    const state =
      active && !comparison.value ? undefined : jobs.states.get(name);
    const tracking = updates.tracked.get(name);
    const activity =
      (active && reading.value) ||
      (tracking?.change === "pending" && tracking.request)
        ? "Loading comparison"
        : compactReviewActivity(
            state?.progress?.phase,
            state?.file?.running ? "running" : undefined,
          );
    let status: string | undefined;
    if (active && readError.value) status = "Comparison unavailable";
    else if (tracking?.error) status = "Refresh failed";
    else if (state?.error || state?.file?.error) status = "Review failed";
    else if (!state?.review) {
      if (state?.completed.size) status = "Partially reviewed";
      else if (tracking?.change || state?.newHead) status = "New commits";
      else if (state) status = "Not reviewed";
    }
    return {
      loadingDetails: active && reading.value,
      refreshing: (active && reading.value) || !!tracking?.request,
      target: state?.list.target ?? configuredBase.value ?? defaultBranch.value,
      files: state?.list.files,
      commits: state?.list.commits,
      level: state?.review?.overview.level,
      activity,
      status,
    };
  }
  watch(
    names,
    (current, before) => {
      updates.select(current, before !== undefined);
      for (const name of jobs.states.keys())
        if (!current.includes(name)) jobs.forget(name);
      if (selected.value && !current.includes(selected.value)) close();
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    () => profile.ready && preferences.autoSummarise,
    (enabled) => {
      if (enabled) void maybeAutoReview();
      else
        for (const state of jobs.states.values())
          if (state.job?.automatic) jobs.cancel(state);
    },
    { flush: "sync" },
  );
  watch(
    [
      () => preferences.reviewModel,
      () => preferences.reviewLength,
      () => preferences.reviewGuidance,
      () => profile.settings.repositoryPreferences[repository]?.reviewGuidance,
      configuredBase,
    ],
    ([, , , , base], [, , , , previousBase]) => {
      if (base !== previousBase) {
        picker.close();
        defaultBranch.value = base;
        updates.reset();
      } else updates.pause();
      jobs.clear();
      if (selected.value) void load("settings");
    },
  );
  watch(
    available,
    (visible) => {
      if (!visible) {
        updates.pause();
        picker.close();
      }
    },
    { flush: "sync" },
  );
  onScopeDispose(reset);
  return {
    repository,
    names,
    card,
    picker,
    selected,
    comparison,
    review,
    reading,
    reviewing: computed(() => !!current.value?.progress?.phase),
    progress: computed(() => current.value?.progress),
    completed: computed(() => current.value?.completed ?? emptyFiles),
    hostFiles: computed(() => current.value?.events ?? emptyEvents),
    fileActivity: computed(() => current.value?.file),
    runFile: (path: string) =>
      available.value && comparison.value
        ? jobs.reviewFile(comparison.value, path)
        : undefined,
    cancelFile: (path: string) => {
      if (current.value?.file?.running && current.value.file.path === path)
        jobs.cancel(current.value);
    },
    error,
    notice: computed(() => notice.value || current.value?.notice || ""),
    saving,
    saveError,
    save,
    open,
    close,
    refresh(name = selected.value) {
      if (!name || !available.value || !names.value.includes(name)) return;
      if (name === selected.value) return load("refresh");
      if (!jobs.states.get(name)?.job) return updates.refreshCard(name);
    },
    refreshHeads: updates.refresh,
    runReview: () => startReview(),
    writeOverview: () => startReview(true),
    cancel,
    reset,
  };
}
