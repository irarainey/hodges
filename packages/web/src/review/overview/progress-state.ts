import type { ReviewProgress } from "@workspace/core/contracts";
import type { PullReviewState } from "./pull-reviews";

// Both comparison kinds count a file only at its terminal event, not when a worker starts it.
export function reviewProgressPatch(
  state: PullReviewState | undefined,
  event: ReviewProgress,
): PullReviewState {
  if (event.kind === "files-listed")
    return {
      revision: event.revision,
      fileCount: { checked: 0, total: event.total },
    };
  if (event.kind === "synthesis")
    return {
      phase: "running",
      ...(event.groups && { overviewGroups: event.groups }),
      ...(event.writing && { writingSince: state?.writingSince ?? Date.now() }),
      ...(event.descriptionCheck && {
        pendingDescriptionCheck: event.descriptionCheck,
      }),
    };
  if (event.kind === "checking-description")
    return {
      phase: "description",
      checkingDescriptionKey: event.key,
      revision: event.revision,
    };
  const count = state?.fileCount;
  return {
    ...(event.kind === "file-done" && { partial: true }),
    ...(event.kind !== "file-start" &&
      count && {
        fileCount: {
          ...count,
          checked: count.checked + 1,
          ...(event.kind === "file-done" &&
            (event.reused
              ? { reused: (count.reused ?? 0) + 1 }
              : { reviewed: (count.reviewed ?? 0) + 1 })),
        },
      }),
  };
}
