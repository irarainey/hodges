import type { ApiClient } from "@workspace/core/contracts";
import { type Ref, ref, shallowRef } from "vue";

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
      const branches = new Set<string>();
      const cursors = new Set<string>();
      let cursor: string | undefined;
      for (let page = 1; ; page++) {
        const result = await api.listBranches(
          repository,
          cursor ?? page,
          request.signal,
        );
        if (request.signal.aborted) return;
        for (const name of result.branches) branches.add(name);
        if (!result.more) {
          defaultBranch.value = result.defaultBranch;
          branches.delete(result.defaultBranch);
          names.value = [...branches].sort((a, b) => a.localeCompare(b));
          break;
        }
        cursor = result.cursor;
        if (cursor) {
          if (cursors.has(cursor))
            throw new Error(
              "The provider repeated a page of branches. Retry loading the list.",
            );
          cursors.add(cursor);
        }
      }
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
