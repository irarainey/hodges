import {
  computed,
  onScopeDispose,
  type Ref,
  ref,
  shallowRef,
  watch,
} from "vue";

export function useDescriptionImagePreview(
  automatic: Readonly<Ref<boolean>>,
  visible: Readonly<Ref<boolean>>,
  read: (
    signal: AbortSignal,
    fresh: boolean,
    onCached: (preview: string) => void,
  ) => Promise<string>,
  onCheckingCached: (checking: boolean) => void,
) {
  const image = ref("");
  const error = ref("");
  const request = shallowRef<AbortController>();
  let decodeFailed = false;

  watch(
    () => !!image.value && !!request.value,
    (checking, _, onCleanup) => {
      if (!checking) return;
      onCheckingCached(true);
      onCleanup(() => onCheckingCached(false));
    },
  );

  function reset() {
    request.value?.abort();
    request.value = undefined;
    image.value = "";
    error.value = "";
  }
  async function load() {
    if (image.value || request.value) return;
    const controller = new AbortController();
    request.value = controller;
    error.value = "";
    try {
      const data = await read(controller.signal, decodeFailed, (cached) => {
        if (!controller.signal.aborted && !decodeFailed) image.value = cached;
      });
      if (!controller.signal.aborted) {
        image.value = data;
        decodeFailed = false;
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        image.value = "";
        error.value =
          cause instanceof Error ? cause.message : "Could not load this image.";
      }
    } finally {
      if (request.value === controller) request.value = undefined;
    }
  }
  watch(
    [automatic, visible],
    ([enabled, inView], [wasEnabled]) => {
      if (enabled && inView && !error.value) void load();
      else if (!enabled && wasEnabled) reset();
    },
    { immediate: true },
  );
  onScopeDispose(reset);
  function unreadable() {
    request.value?.abort();
    request.value = undefined;
    decodeFailed = true;
    image.value = "";
    error.value = "This image could not be displayed.";
  }
  return {
    image,
    error,
    loading: computed(() => !!request.value),
    load,
    unreadable,
  };
}
