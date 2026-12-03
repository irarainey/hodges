import type {
  ApiClient,
  CommitAuditEntry,
  PullReport,
  ReviewedPullDetails,
  ReviewLength,
} from "@workspace/core/contracts";
import { type MaybeRefOrGetter, shallowRef, toValue } from "vue";
import { queueSummary } from "../../api/summary-queue";

interface CommitReviewState {
  report?: PullReport;
  error?: string;
  phase?: "queued" | "running";
  fileCount?: { checked: number; total: number };
  synthesising?: boolean;
  chunk?: { path: string; completed: number; total: number };
}

export function createCommitReviews(
  api: Pick<ApiClient, "summarisePull">,
  repository: string,
  number: number,
  model: MaybeRefOrGetter<string | undefined>,
  length: ReviewLength,
  concurrency: () => number,
  generated: (report: PullReport) => void,
  onManualRestart?: () => void,
) {
  const head = shallowRef<string>();
  const current = shallowRef<CommitReviewState>({});
  const history = shallowRef<CommitAuditEntry[]>([]);
  const errors = shallowRef(new Map<string, string>());
  let request: AbortController | undefined;

  function cancel() {
    request?.abort();
    request = undefined;
    if (current.value.phase) current.value = {};
  }
  function reset() {
    cancel();
    current.value = {};
  }
  function setHead(id?: string) {
    if (head.value !== id) reset();
    head.value = id;
  }
  async function review() {
    const commit = head.value;
    if (!commit || request) return;
    const requestedModel = toValue(model);
    if (current.value.report || current.value.error) onManualRestart?.();
    const job = new AbortController();
    request = job;
    const { signal } = job;
    current.value = { phase: "queued" };
    try {
      const queued = { repository, number, signal };
      const result = await queueSummary("queueCommit", queued, () => {
        current.value = { phase: "running" };
        return api.summarisePull(
          repository,
          number,
          signal,
          { commit },
          requestedModel,
          length,
          { concurrency: concurrency() },
          (event) => {
            if (signal.aborted || (event.revision && event.revision !== commit))
              return;
            if (event.kind === "files-listed")
              current.value = {
                phase: "running",
                fileCount: { checked: 0, total: event.total },
              };
            else if (event.kind === "synthesis")
              current.value = { phase: "running", synthesising: true };
            else if (event.kind === "file-start" && event.chunk)
              current.value = {
                ...current.value,
                chunk: { path: event.path, ...event.chunk },
              };
            else if (
              current.value.fileCount &&
              (event.kind === "file-done" ||
                event.kind === "file-error" ||
                event.kind === "file-unavailable")
            ) {
              const { checked, total } = current.value.fileCount;
              current.value = {
                phase: "running",
                fileCount: { checked: checked + 1, total },
              };
            }
          },
        );
      });
      signal.throwIfAborted();
      if (result.findings || result.revision !== commit)
        throw new Error("The review did not match the selected commit.");
      const { revision: _, ...report } = result;
      const displayed =
        requestedModel === toValue(model)
          ? report
          : { ...report, previous: true as const };
      current.value = { report: displayed };
      history.value = [
        { id: commit, report, reviewedAt: report.reviewedAt },
        ...history.value,
      ];
      generated(displayed);
    } catch (error) {
      if (!signal.aborted)
        current.value = {
          error:
            error instanceof Error
              ? error.message
              : "Could not review this commit.",
        };
    } finally {
      if (request === job) request = undefined;
    }
  }
  return {
    setHead,
    reset,
    review,
    cancel,
    get head() {
      return head.value;
    },
    get current() {
      return current.value;
    },
    get history() {
      return history.value;
    },
    get errors() {
      return errors.value;
    },
    get progressLabel() {
      const { phase, synthesising, fileCount } = current.value;
      if (!phase) return undefined;
      if (phase === "queued") return "Waiting to review the latest commit";
      if (synthesising) return "Writing the commit summary";
      const chunk = current.value.chunk;
      if (chunk)
        return chunk.completed === chunk.total
          ? `Combining review of ${chunk.path}`
          : `Reviewing ${chunk.path}: ${chunk.completed} of ${chunk.total} blocks complete`;
      if (fileCount)
        return `Commit files checked: ${fileCount.checked} of ${fileCount.total}`;
      return "Loading commit changes";
    },
    markPrevious() {
      if (current.value.report)
        current.value = { report: { ...current.value.report, previous: true } };
    },
    restore(cached: ReviewedPullDetails["cached"], restoreCurrent: boolean) {
      history.value = cached?.commitHistory ?? [];
      errors.value = new Map(
        cached?.commits?.flatMap(({ id, error }) =>
          error ? [[id, error] as const] : [],
        ),
      );
      const saved = cached?.commits?.find(({ id }) => id === head.value);
      if (restoreCurrent && !request)
        current.value = saved?.error
          ? { error: saved.error }
          : { report: saved?.report };
    },
  };
}
