import type {
  ReviewedPullDetails,
  ReviewProgress,
} from "@workspace/core/contracts";
import { shallowReactive } from "vue";

// Keep terminal errors with the PR, not with the currently open detail pane.
export class FileReviewFailures {
  private readonly errors = shallowReactive(
    new Map<string, { revision?: string; message: string }>(),
  );

  get(path: string, revision?: string) {
    const error = this.errors.get(path);
    if (error && error.revision === revision) return error.message;
  }

  set(path: string, revision: string | undefined, message: string) {
    this.errors.set(path, { revision, message });
  }

  remove(path: string, revision?: string) {
    if (this.errors.get(path)?.revision === revision) this.errors.delete(path);
  }

  progressed(event: ReviewProgress) {
    if (event.kind === "file-error")
      this.set(event.path, event.revision, event.message);
    else if (event.kind === "file-done")
      this.remove(event.file.path, event.revision);
    else if (event.kind === "file-unavailable")
      this.remove(event.path, event.revision);
  }

  restore({ revision, cached }: ReviewedPullDetails) {
    if (
      !revision ||
      cached?.outdatedHead ||
      cached?.pull?.previous ||
      !cached?.pull?.failedFilePaths
    )
      return;
    const reviewed = new Set(
      cached.files
        .filter((file) => !file.report.previous)
        .map((file) => file.path),
    );
    for (const path of cached.pull.failedFilePaths)
      if (!reviewed.has(path) && this.get(path, revision) === undefined)
        this.set(path, revision, "Choose Review again to retry this file.");
  }

  clear() {
    this.errors.clear();
  }
}
