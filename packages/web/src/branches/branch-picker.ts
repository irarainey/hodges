import type { ApiClient } from "@workspace/core/contracts";
import { type Ref, ref, shallowRef } from "vue";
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
