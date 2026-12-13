import type { BranchComparison, BranchReview } from "@workspace/core/contracts";
import {
  parseRepository,
  StaleFileDiffError,
} from "@workspace/core/repositories";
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
import { useVisibleDetailRead } from "../workspace/visible-detail-read";
import { createBranchPicker } from "./branch-picker";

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
  const picker = createBranchPicker(api, repository, available);
  const selected = ref<string>();
  const saving = ref(false);
  const saveError = ref("");
  const reading = ref(false);
  const comparison = shallowRef<BranchComparison>();
  const review = shallowRef<BranchReview>();
  const error = ref("");
  const notice = ref("");
  const read = useVisibleDetailRead(available);
  const reviewRun = shallowRef<AbortController>();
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
  function stopReview() {
    reviewRun.value?.abort();
    reviewRun.value = undefined;
  }
  function close() {
    read.clear();
    stopReview();
    selected.value = undefined;
    comparison.value = undefined;
    reading.value = false;
    review.value = undefined;
    error.value = "";
    notice.value = "";
  }
  function refresh() {
    const branch = selected.value;
    if (!available.value || !branch) return;
    stopReview();
    comparison.value = undefined;
    error.value = "";
    notice.value = "";
    reading.value = true;
    return read.start(async (signal) => {
      try {
        const result = await api.getBranchComparison(
          repository,
          branch,
          signal,
        );
        if (signal.aborted) return;
        if (result.branch !== branch)
          throw new Error(
            "The comparison is for another branch. Refresh to try again.",
          );
        if (review.value?.revision !== result.revision)
          review.value = undefined;
        comparison.value = result;
      } catch (cause) {
        if (!signal.aborted)
          error.value =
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
    return refresh();
  }
  async function runReview() {
    const data = comparison.value;
    if (!available.value || !data?.files.items.length || reviewRun.value)
      return;
    const request = new AbortController();
    reviewRun.value = request;
    error.value = "";
    notice.value = "";
    try {
      const result = await api.reviewBranch(
        repository,
        data.branch,
        data.revision,
        request.signal,
        preferences.reviewModel,
        preferences.reviewLength,
      );
      if (request.signal.aborted) return;
      if (result.revision !== data.revision)
        throw new StaleFileDiffError(
          "The comparison changed. Refresh the branch before reviewing it again.",
        );
      review.value = result;
    } catch (cause) {
      if (!request.signal.aborted) {
        if (cause instanceof StaleFileDiffError) {
          comparison.value = undefined;
          review.value = undefined;
        }
        error.value =
          cause instanceof Error
            ? cause.message
            : "Could not review the branch.";
      }
    } finally {
      if (reviewRun.value === request) reviewRun.value = undefined;
    }
  }
  function cancel() {
    if (reading.value) {
      read.clear();
      reading.value = false;
      notice.value = "Comparison cancelled.";
    } else if (reviewRun.value) {
      stopReview();
      notice.value = "Branch review cancelled.";
    }
  }
  function reset() {
    generation++;
    saving.value = false;
    saveError.value = "";
    picker.close();
    close();
  }
  watch(
    names,
    (current) => {
      if (selected.value && !current.includes(selected.value)) close();
    },
    { flush: "sync" },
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
    picker,
    selected,
    comparison,
    review,
    reading,
    reviewing: computed(() => !!reviewRun.value),
    error,
    notice,
    saving,
    saveError,
    save,
    open,
    close,
    refresh,
    runReview,
    cancel,
    reset,
  };
}
