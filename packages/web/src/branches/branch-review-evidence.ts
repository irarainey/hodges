import type {
  BranchComparison,
  BranchReview,
  CachedFileReport,
  ReviewProgress,
} from "@workspace/core/contracts";
import { excludedFileCategory } from "@workspace/core/risk";
import { shallowReactive } from "vue";
import type { DisplayFileReview } from "../review/files/file-list";

export function savedEvidence(data: BranchComparison) {
  const files = data.cached?.files ?? [];
  const completed = shallowReactive(new Map<string, DisplayFileReview>());
  for (const file of files) completed.set(file.path, file);
  for (const file of data.cached?.retainedFiles ?? [])
    completed.set(file.path, { ...file, retainedAfterFailure: true });
  return {
    completed,
    review: data.cached?.overview && {
      revision: data.revision,
      ...data.cached,
      overview: data.cached.overview,
    },
  };
}

export function restoreFailures(
  data: BranchComparison,
  events: Map<string, ReviewProgress>,
) {
  for (const [path, event] of events)
    if (event.kind !== "file-error") events.delete(path);
  updateFileFailures(data.revision, data.cached, events);
}

export function updateFileFailures(
  revision: string,
  saved: BranchReview | BranchComparison["cached"],
  events: Map<string, ReviewProgress>,
) {
  const completed = new Set(saved?.files.map(({ path }) => path));
  for (const [path, event] of events)
    if (event.kind === "file-error" && completed.has(path)) events.delete(path);
  for (const path of [
    ...(saved?.overview?.failedFilePaths ?? []),
    ...(saved?.retainedFiles?.map((file) => file.path) ?? []),
  ]) {
    if (!completed.has(path) && events.get(path)?.kind !== "file-error")
      events.set(path, {
        kind: "file-error",
        revision,
        path,
        message: "Review this file again to retry.",
      });
  }
}

export function completedResult(
  data: BranchComparison,
  result: BranchReview,
  streamed: ReadonlyMap<string, CachedFileReport>,
) {
  const listed = new Map(data.files.items.map((file) => [file.path, file]));
  const completed = shallowReactive(new Map<string, DisplayFileReview>());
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
  for (const file of result.retainedFiles ?? []) {
    const listedFile = listed.get(file.path);
    if (
      listedFile?.fingerprint === file.fingerprint &&
      file.report.reviewedHead === data.head
    )
      completed.set(file.path, { ...file, retainedAfterFailure: true });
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
