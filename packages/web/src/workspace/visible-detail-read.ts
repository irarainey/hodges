import type {
  PullOpenPreview,
  PullOpenUpdate,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import {
  type PullTabBadges,
  RepositoryAccessError,
} from "@workspace/core/repositories";
import { type ComputedRef, shallowRef, watch } from "vue";
import type { PullReviewState } from "../review/overview/pull-reviews";

type DisplayRead = (signal: AbortSignal) => Promise<void>;

export function restoredReview(data: ReviewedPullDetails): PullReviewState {
  const report = data.cached?.pull;
  return {
    report,
    revision: data.revision,
    outdatedHead: data.cached?.outdatedHead,
    level: report?.level,
    partial: !!data.cached?.files.length,
    descriptionError: undefined,
    overviewError: undefined,
    cancelled: undefined,
  };
}

export function invalidatedReview(
  state: PullReviewState | undefined,
  data: ReviewedPullDetails,
  previousRevision?: string,
) {
  if (!state?.phase) return false;
  const runRevision = state.revision ?? previousRevision;
  return (
    (!!data.revision &&
      !!runRevision &&
      data.revision !== runRevision &&
      (!!data.cached?.outdatedHead ||
        (!!previousRevision && previousRevision !== data.revision))) ||
    (state.phase === "description" &&
      !state.files &&
      state.checkingDescriptionKey !== data.descriptionKey)
  );
}

export function useOpeningPreview() {
  const description = shallowRef<PullOpenPreview>();
  const badgePreview = shallowRef<PullTabBadges>();
  return {
    description,
    badgePreview,
    receive(update: PullOpenUpdate) {
      if ("tabBadges" in update) badgePreview.value = update.tabBadges;
      else description.value = update;
    },
    clear() {
      description.value = undefined;
      badgePreview.value = undefined;
    },
    failed(cause: unknown) {
      const wording = description.value;
      badgePreview.value = undefined;
      description.value =
        wording && !(cause instanceof RepositoryAccessError)
          ? { title: wording.title, description: wording.description }
          : undefined;
    },
  };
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
