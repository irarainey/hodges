import { computed } from "vue";
import type { DisplayChange } from "../diff/display-change";
import type { ChangedFileReviews } from "../review/files/changed-file-view";
import type { BranchWorkspace } from "./branch-workspace";

export function branchFileReviews(
  controller: BranchWorkspace,
): ChangedFileReviews {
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
          : {
              ...file,
              kind: "unavailable",
              reason: "No text diff was available for this file.",
            },
      );
    }
    return changes;
  });
  return {
    get previews() {
      return previews.value;
    },
    visibleFile(path) {
      if (fileActivity.value?.running && fileActivity.value.path === path)
        return;
      return completed.value.get(path);
    },
    stateFor(path) {
      const local = fileActivity.value;
      if (local?.path === path) {
        if (local.running) return { kind: "running" };
        if (local.error) return { kind: "error", message: local.error };
      }
      const change = previews.value.get(path);
      if (change?.kind === "unavailable") return change;
      if (change?.partial)
        return { kind: "unavailable", reason: "The text diff is incomplete." };
      if (!change?.fingerprint)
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
  };
}
