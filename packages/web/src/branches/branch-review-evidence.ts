import type {
  BranchComparison,
  BranchReview,
  CachedFileReport,
  ReviewProgress,
} from "@workspace/core/contracts";
import { excludedFileCategory } from "@workspace/core/risk";
import { shallowReactive } from "vue";

export function savedEvidence(data: BranchComparison) {
  const files = data.cached?.files ?? [];
  return {
    completed: shallowReactive(new Map(files.map((file) => [file.path, file]))),
    review: data.cached?.overview && {
      revision: data.revision,
      overview: data.cached.overview,
      files,
    },
  };
}

export function restoreFailures(
  data: BranchComparison,
  events: Map<string, ReviewProgress>,
) {
  const completed = new Set(data.cached?.files.map(({ path }) => path));
  for (const [path, event] of events)
    if (event.kind !== "file-error" || completed.has(path)) events.delete(path);
  for (const path of data.cached?.overview?.failedFilePaths ?? []) {
    if (!completed.has(path) && !events.has(path))
      events.set(path, {
        kind: "file-error",
        revision: data.revision,
        path,
        message: "The file review failed. Review this file again to retry.",
      });
  }
}

export function completedResult(
  data: BranchComparison,
  result: BranchReview,
  streamed: ReadonlyMap<string, CachedFileReport>,
) {
  const listed = new Map(data.files.items.map((file) => [file.path, file]));
  const completed = shallowReactive(new Map<string, CachedFileReport>());
  for (const { path, report } of result.files) {
    const fingerprint =
      listed.get(path)?.fingerprint ?? streamed.get(path)?.fingerprint;
    if (!fingerprint) continue;
    const previous = streamed.get(path);
    completed.set(path, {
      path,
      fingerprint,
      report,
      ...(previous?.discussed &&
        report.chatId &&
        previous.report.chatId === report.chatId && { discussed: true }),
    });
  }
  return completed;
}

export function canWriteBranchOverview(
  data: BranchComparison | undefined,
  completed: ReadonlyMap<string, CachedFileReport>,
) {
  return (
    completed.size > 0 &&
    !!data?.files.items.every(
      (file) =>
        excludedFileCategory(file.path) ||
        !file.patch ||
        file.partial ||
        completed.has(file.path),
    )
  );
}
