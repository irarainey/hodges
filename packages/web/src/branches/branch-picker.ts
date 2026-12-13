import type { ApiClient } from "@workspace/core/contracts";
import { computed, type Ref, ref, shallowRef } from "vue";

export function createBranchPicker(
  api: ApiClient,
  repository: string,
  available: Ref<boolean>,
  defaultBranch: Ref<string | undefined>,
) {
  const opened = ref(false);
  const query = ref("");
  const names = shallowRef<string[]>([]);
  const loading = ref(false);
  const more = ref(false);
  const error = ref("");
  let page = 0;
  let cursor: string | undefined;
  let current: AbortController | undefined;

  function close() {
    current?.abort();
    current = undefined;
    opened.value = false;
    loading.value = false;
    names.value = [];
    query.value = "";
    error.value = "";
    more.value = false;
    page = 0;
    cursor = undefined;
  }
  async function loadMore() {
    if (!available.value || !opened.value || current || (page && !more.value))
      return;
    const request = new AbortController();
    current = request;
    loading.value = true;
    error.value = "";
    try {
      const result = await api.listBranches(
        repository,
        cursor ?? page + 1,
        request.signal,
      );
      if (request.signal.aborted) return;
      defaultBranch.value = result.defaultBranch;
      names.value = [...new Set([...names.value, ...result.branches])].filter(
        (name) => name !== result.defaultBranch,
      );
      more.value = result.more;
      cursor = result.cursor;
      page++;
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
    query,
    loading,
    more,
    error,
    matches: computed(() => {
      const search = query.value.trim().toLowerCase();
      return names.value.filter((name) => name.toLowerCase().includes(search));
    }),
    contains: (name: string) => names.value.includes(name),
    open() {
      if (opened.value || !available.value) return;
      opened.value = true;
      return loadMore();
    },
    loadMore,
    close,
  };
}
