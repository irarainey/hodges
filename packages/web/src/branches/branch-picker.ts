import type { ApiClient } from "@workspace/core/contracts";
import { computed, type Ref, ref, shallowRef } from "vue";
import { webActivity } from "../api/activity";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { listRepositoryBranches } from "./list-branches";

export function createBranchPicker(
  api: ApiClient,
  repository: string,
  available: Ref<boolean>,
  defaultBranch: Ref<string | undefined>,
) {
  const opened = ref(false);
  const choice = ref("");
  const names = shallowRef<string[]>([]);
  const loading = ref(false);
  const error = ref("");
  let current: AbortController | undefined;

  function close() {
    current?.abort();
    current = undefined;
    opened.value = false;
    loading.value = false;
    names.value = [];
    choice.value = "";
    error.value = "";
  }

  async function load() {
    if (!available.value || !opened.value || current) return;
    const request = new AbortController();
    current = request;
    loading.value = true;
    error.value = "";
    try {
      const branches = await listRepositoryBranches(
        api,
        repository,
        request.signal,
      );
      if (request.signal.aborted) return;
      defaultBranch.value = branches.defaultBranch;
      names.value = branches.names.filter(
        (name) => name !== branches.defaultBranch,
      );
    } catch (cause) {
      if (!request.signal.aborted)
        error.value =
          cause instanceof Error ? cause.message : "Could not load branches.";
    } finally {
      if (current === request) {
        current = undefined;
        loading.value = false;
      }
    }
  }
  return {
    opened,
    choice,
    names,
    loading,
    error,
    open() {
      if (opened.value || !available.value) return;
      opened.value = true;
      return load();
    },
    retry: load,
    close,
  };
}

export function useFollowedBranches(
  api: ApiClient,
  repository: string,
  available: Ref<boolean>,
) {
  const profile = useWorkspaceProfile();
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
  const saving = ref(false);
  const saveError = ref("");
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
  function resetPicker() {
    generation++;
    saving.value = false;
    saveError.value = "";
    defaultBranch.value = undefined;
    picker.close();
  }
  return {
    configuredBase,
    names,
    defaultBranch,
    picker,
    saving,
    saveError,
    save,
    resetPicker,
  };
}
