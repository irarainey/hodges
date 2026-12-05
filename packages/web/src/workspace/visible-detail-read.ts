import type { PullOpenPreview } from "@workspace/core/contracts";
import { RepositoryAccessError } from "@workspace/core/repositories";
import { type ComputedRef, watch } from "vue";

type DisplayRead = (signal: AbortSignal) => Promise<void>;

export function wordingAfterFailure(
  preview: PullOpenPreview | undefined,
  cause: unknown,
) {
  if (preview && !(cause instanceof RepositoryAccessError))
    return { title: preview.title, description: preview.description };
}

// Keep the selected PR across repository switches, not its unfinished provider read.
export function useVisibleDetailRead(active: ComputedRef<boolean>) {
  let pending: DisplayRead | undefined;
  let current: AbortController | undefined;

  function stop() {
    const controller = current;
    current = undefined;
    controller?.abort();
  }
  async function resume() {
    if (!pending) return;
    const controller = new AbortController();
    current = controller;
    try {
      await pending(controller.signal);
    } finally {
      if (current === controller) {
        current = undefined;
        pending = undefined;
      }
    }
  }
  watch(active, (visible) => (visible ? void resume() : stop()), {
    flush: "sync",
  });
  return {
    start(read: DisplayRead) {
      stop();
      pending = read;
      if (active.value) return resume();
    },
    clear() {
      stop();
      pending = undefined;
    },
  };
}
