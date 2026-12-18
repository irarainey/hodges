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
import { useApiClient } from "../api/injection";
import { usePreferences } from "../preferences/preferences";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { useVisibleDetailRead } from "../workspace/visible-detail-read";
import { branchCard } from "./branch-card";
import { createComparisonReads } from "./branch-comparison-reads";
import { useFollowedBranches } from "./branch-picker";
import { createBranchReviews } from "./branch-reviews";
import { createBranchUpdates } from "./branch-updates";

export type BranchWorkspace = ReturnType<typeof useBranchWorkspace>;

export function useBranchWorkspace(
  repository: string,
  active: ComputedRef<boolean>,
) {
  const cooldown = { retryAt: 0 };
  const api = useApiClient();
  const profile = useWorkspaceProfile();
  const preferences = usePreferences();
  const available = active;
  const {
    configuredBase,
    names,
    defaultBranch,
    picker,
    saving,
    saveError,
    save,
    resetPicker,
  } = useFollowedBranches(api, repository, available);
  const selected = ref<string>();
  const reading = ref(false);
  const comparison = shallowRef<BranchComparison>();
  const readError = ref("");
  const notice = ref("");
  const read = useVisibleDetailRead(available);
  const cardReads = createComparisonReads(api, repository, preferences);
  const { compare } = cardReads;
  const jobs = createBranchReviews(
    api,
    repository,
    preferences,
    (data, message) => {
      const tracking = updates.tracked.get(data.branch);
      if (tracking) tracking.error = message;
      if (
        selected.value !== data.branch ||
        (comparison.value && comparison.value.revision !== data.revision)
      )
        return;
      comparison.value = undefined;
      readError.value = message;
    },
    (data) => updates.reviewed(data),
    async (branch, signal) => {
      const saved = await compare(branch, signal);
      if (
        !signal.aborted &&
        comparison.value?.branch === branch &&
        comparison.value.revision === saved.revision
      )
        comparison.value = saved;
      return saved;
    },
  );
  const reviewNewCommits = () =>
    profile.ready && preferences.autoSummarise && preferences.autoReviewNewHead;
  const updates = createBranchUpdates({
    cooldown,
    available: () => available.value,
    reading: (name) =>
      (selected.value === name && reading.value) || cardReads.pending.has(name),
    head: (name, signal) => api.getBranchHead(repository, name, signal),
    target: (signal) => api.getBranchTarget(repository, signal),
    invalidate(name) {
      jobs.forget(name);
      if (selected.value !== name) return;
      comparison.value = undefined;
      readError.value = "";
      notice.value = "";
    },
    async refreshComparison(name, signal, expected): Promise<void> {
      if (
        expected?.head !== undefined &&
        !expected.restore &&
        selected.value !== name &&
        !reviewNewCommits()
      )
        return;
      const data = await compare(name, signal, expected);
      if (signal.aborted) return;
      const newHead = updates.compared(data);
      const state = jobs.open(data);
      if (selected.value === name) comparison.value = data;
      defaultBranch.value = data.defaultBranch;
      if (!expected?.restore && newHead && reviewNewCommits() && !state.review)
        void jobs.review(data, false, true);
    },
  });
  const current = computed(
    () => comparison.value && jobs.states.get(comparison.value.branch),
  );
  const unreviewedPush = computed(
    () => selected.value && updates.tracked.get(selected.value)?.unreviewedPush,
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
  function close() {
    read.clear();
    selected.value = undefined;
    comparison.value = undefined;
    reading.value = false;
    readError.value = "";
    notice.value = "";
  }
  function load(intent: "open" | "refresh" | "settings") {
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
        const cardRead = cardReads.pending.get(branch);
        const result = await (cardRead?.result ?? compare(branch, signal));
        if (signal.aborted) return;
        if (cardRead?.request.signal.aborted) return;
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
            : jobs.open(result);
        comparison.value = result;
        readError.value = "";
        defaultBranch.value = result.defaultBranch;
        if (
          !cardRead &&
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
  function open(branch: string) {
    if (!available.value || !names.value.includes(branch)) return;
    picker.close();
    if (selected.value === branch) return;
    close();
    selected.value = branch;
    return load("open");
  }
  function reviewCard(name: string) {
    const tracking = updates.tracked.get(name);
    const state = jobs.states.get(name);
    if (
      !available.value ||
      !tracking ||
      state?.job ||
      state?.restoring ||
      (selected.value === name && reading.value)
    )
      return;
    updates.cancel(name);
    tracking.error = undefined;
    return cardReads.review(
      name,
      (data) => {
        updates.compared(data);
        jobs.open(data);
        if (selected.value === name) {
          comparison.value = data;
          readError.value = "";
        }
        if (data.files.items.length) void jobs.review(data);
        else tracking.error = "No changed files are available to review.";
      },
      (cause) => {
        tracking.error =
          cause instanceof Error
            ? cause.message
            : "Could not load the branch comparison.";
      },
    );
  }
  function maybeAutoReview() {
    if (
      profile.ready &&
      preferences.autoSummarise &&
      !review.value &&
      (!unreviewedPush.value || preferences.autoReviewNewHead)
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
    } else if (current.value?.job) return jobs.cancel(current.value);
  }
  function reset() {
    cooldown.retryAt = 0;
    resetPicker();
    cardReads.clear();
    updates.reset();
    jobs.clear();
    close();
  }
  function card(name: string) {
    const active = name === selected.value;
    const state =
      active && !comparison.value ? undefined : jobs.states.get(name);
    return branchCard(
      state,
      updates.tracked.get(name),
      (active && reading.value) || cardReads.pending.has(name),
      active ? readError.value : "",
      configuredBase.value ?? defaultBranch.value,
    );
  }
  watch(
    names,
    (current, before) => {
      updates.select(current, before !== undefined);
      for (const name of cardReads.pending.keys())
        if (!current.includes(name)) cardReads.cancel(name);
      for (const name of jobs.states.keys())
        if (!current.includes(name)) jobs.forget(name);
      if (selected.value && !current.includes(selected.value)) close();
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    () => profile.ready && preferences.autoSummarise,
    (enabled) => {
      if (!enabled)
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
      }
      updates.pause();
      cardReads.clear();
      jobs.clear();
      if (selected.value) void load("settings");
    },
  );
  // A preference save can change both switches and the review profile at once.
  watch(
    [
      () => profile.ready && preferences.autoSummarise,
      () => preferences.autoReviewNewHead,
    ],
    ([enabled, pushes], [wasEnabled]) => {
      if (enabled && (!wasEnabled || (pushes && unreviewedPush.value)))
        void maybeAutoReview();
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
    restoring: computed(() => !!current.value?.restoring),
    reviewing: computed(() => !!current.value?.progress?.phase),
    cancelled: computed(() => !!current.value?.cancelled),
    progress: computed(() => current.value?.progress),
    completed: computed(() => current.value?.completed ?? emptyFiles),
    hostFiles: computed(() => current.value?.events ?? emptyEvents),
    fileActivity: computed(() => current.value?.file),
    runFile: (path: string) =>
      available.value && comparison.value
        ? jobs.reviewFile(comparison.value, path)
        : undefined,
    cancelFile: (path: string) => {
      if (current.value?.file?.phase && current.value.file.path === path)
        return jobs.cancel(current.value);
    },
    error,
    notice: computed(() => notice.value || current.value?.notice || ""),
    saving,
    saveError,
    save,
    open,
    reviewCard,
    cancelCard(name: string) {
      cardReads.cancel(name);
      if (selected.value === name && reading.value) cancel();
      else {
        const state = jobs.states.get(name);
        if (state?.job) return jobs.cancel(state);
      }
    },
    close,
    refresh(name = selected.value) {
      if (
        !name ||
        !available.value ||
        !names.value.includes(name) ||
        cardReads.pending.has(name)
      )
        return;
      if (name === selected.value) return load("refresh");
      if (!jobs.states.get(name)?.job) return updates.refreshCard(name);
    },
    refreshHeads: updates.refresh,
    cooldown,
    generatePullDraft: (data: BranchComparison, signal: AbortSignal) =>
      api.generatePullDraft(
        repository,
        data.branch,
        data.revision,
        signal,
        preferences.reviewModel,
        preferences.reviewLength,
      ),
    runReview: () => startReview(),
    writeOverview: () => startReview(true),
    cancel,
    reset,
  };
}
