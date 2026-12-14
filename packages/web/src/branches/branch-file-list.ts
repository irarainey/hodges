import { computed } from "vue";
import type { DisplayChange } from "../diff/display-change";
import type { ChangedFileReviews } from "../review/files/changed-file-view";
import type { BranchWorkspace } from "./branch-workspace";

export type BranchFileReviews = ReturnType<typeof branchFileReviews>;

export function branchFileReviews(controller: BranchWorkspace) {
  const { comparison, completed, fileActivity, hostFiles } = controller;
  const previews = computed(() => {
    const changes = new Map<string, DisplayChange>();
    for (const file of comparison.value?.files.items ?? []) {
      const { patch } = file;
      changes.set(
        file.path,
        patch
          ? {
              ...file,
              kind: "patch",
              patch,
              revision: comparison.value?.revision,
            }
          : file.deferred
            ? {
                kind: "deferred",
                reason:
                  "This diff exceeded the comparison’s preview budget. Review this file on its own to assess it.",
                fingerprint: file.fingerprint,
              }
            : {
                ...file,
                kind: "unavailable",
                reason: "No text diff was available for this file.",
              },
      );
    }
    return changes;
  });
  function currentChatId(path: string) {
    const saved = completed.value.get(path);
    const change = previews.value.get(path);
    if (
      saved &&
      !saved.report.previous &&
      ((change?.kind === "patch" &&
        !change.partial &&
        change.fingerprint === saved.fingerprint) ||
        (change?.kind === "deferred" &&
          (!change.fingerprint || change.fingerprint === saved.fingerprint)))
    )
      return saved.report.chatId;
  }
  const currentChatIds = computed(() => {
    const data = comparison.value;
    if (!data) return;
    const ids = new Set<string>();
    const review = controller.review.value;
    if (
      review?.revision === data.revision &&
      !review.overview.previous &&
      review.overview.chatId
    )
      ids.add(review.overview.chatId);
    for (const path of completed.value.keys()) {
      const id = currentChatId(path);
      if (id) ids.add(id);
    }
    return ids;
  });
  function noteDiscussion(id: string, discussed = true) {
    for (const [path, file] of completed.value) {
      if (
        file.report.chatId === id &&
        !!file.discussed !== discussed &&
        (!discussed || currentChatId(path) === id)
      ) {
        completed.value.set(path, {
          ...file,
          discussed: discussed || undefined,
        });
        return;
      }
    }
  }
  function visibleFile(path: string) {
    return completed.value.get(path);
  }
  const files = {
    visibleFile,
    currentChatId,
    discussionId(path) {
      if (visibleFile(path)?.discussed) return currentChatId(path);
    },
    get previews() {
      return previews.value;
    },
    stateFor(path) {
      const local = fileActivity.value;
      if (local?.path === path) {
        if (local.phase) return { kind: local.phase };
        if (local.error) return { kind: "error", message: local.error };
      }
      const change = previews.value.get(path);
      if (change?.kind === "unavailable") return change;
      if (change?.kind === "patch" && change.partial)
        return { kind: "unavailable", reason: "The text diff is incomplete." };
      if (change?.kind !== "deferred" && !change?.fingerprint)
        return {
          kind: "unavailable",
          reason: "Refresh the comparison before reviewing this diff.",
        };
      const event = hostFiles.value.get(path);
      if (
        event?.kind === "file-error" &&
        event.revision === comparison.value?.revision
      )
        return { kind: "error", message: event.message };
    },
    review: (path) => controller.runFile(path),
    cancel: (path) => controller.cancelFile(path),
  } satisfies ChangedFileReviews;
  return Object.assign(files, { currentChatIds, noteDiscussion });
}
