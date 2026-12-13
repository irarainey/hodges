import type {
  BranchComparison,
  CachedFileReport,
  ReviewProgress,
} from "@workspace/core/contracts";
import { parseRepository } from "@workspace/core/repositories";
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

export type BranchWorkspace = ReturnType<typeof useBranchWorkspace>;

export function useBranchWorkspace(
  repository: string,
  active: ComputedRef<boolean>,
) {
  const api = useApiClient();
  const profile = useWorkspaceProfile();
  const preferences = usePreferences();
  const supported = parseRepository(repository).provider === "github";
  const available = computed(() => active.value && supported);
  const names = computed(
    () => profile.settings.selectedBranches[repository] ?? [],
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
        comparison.value?.revision !== data.revision
      )
        return;
      comparison.value = undefined;
      readError.value = message;
    },
  );
  const current = computed(
    () => comparison.value && jobs.states.get(comparison.value.branch),
  );
  const review = computed(() => current.value?.review);
  const error = computed(() => readError.value || current.value?.error || "");
  const emptyFiles = new Map<string, CachedFileReport>();
  const emptyEvents = new Map<string, ReviewProgress>();
  let generation = 0;

  async function save(name: string, action: "add" | "remove") {
    if (!available.value || saving.value) return;
    if (
      action === "add"
        ? names.value.includes(name) || !picker.contains(name)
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
    if (!supported || !branch) return;
    const previous = jobs.states.get(branch);
    const busy = previous?.job;
    comparison.value = undefined;
    readError.value = "";
    notice.value = "";
    reading.value = true;
    return read.start(async (signal) => {
      try {
        const result = await api.getBranchComparison(
          repository,
          branch,
          signal,
          preferences.reviewModel,
          preferences.reviewLength,
        );
        if (signal.aborted) return;
        if (result.branch !== branch)
          throw new Error(
            "The comparison is for another branch. Refresh to try again.",
          );
        const state =
          busy &&
          previous?.revision === result.revision &&
          jobs.states.get(branch) === previous
            ? previous
            : jobs.open(result);
        comparison.value = result;
        defaultBranch.value = result.defaultBranch;
        if (intent === "review") void startReview();
        else if (
          intent !== "settings" &&
          (intent === "open" || previous?.revision !== result.revision) &&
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
    jobs.clear();
    defaultBranch.value = undefined;
    close();
  }
  function card(name: string) {
    const active = name === selected.value;
    const state =
      active && !comparison.value ? undefined : jobs.states.get(name);
    const activity =
      active && reading.value
        ? "Loading comparison"
        : compactReviewActivity(
            state?.progress?.phase,
            state?.file?.running ? "running" : undefined,
          );
    let status: string | undefined;
    if (active && readError.value) status = "Comparison unavailable";
    else if (state?.error || state?.file?.error) status = "Review failed";
    else if (state && !state.review)
      status = state.completed.size ? "Partially reviewed" : "Not reviewed";
    return {
      target: state?.list.target ?? defaultBranch.value,
      files: state?.list.files,
      commits: state?.list.commits,
      level: state?.review?.overview.level,
      activity,
      status,
    };
  }
  watch(
    names,
    (current) => {
      for (const name of jobs.states.keys())
        if (!current.includes(name)) jobs.forget(name);
      if (selected.value && !current.includes(selected.value)) close();
    },
    { flush: "sync" },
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
    ],
    () => {
      jobs.clear();
      if (selected.value) void load("settings");
    },
  );
  watch(
    available,
    (visible) => {
      if (!visible) picker.close();
    },
    { flush: "sync" },
  );
  onScopeDispose(reset);
  return {
    repository,
    supported,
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
    refresh: () => load("refresh"),
    runReview: () => startReview(),
    writeOverview: () => startReview(true),
    cancel,
    reset,
  };
}
