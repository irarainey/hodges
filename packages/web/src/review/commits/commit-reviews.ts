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
  const states = shallowRef(new Map<string, CommitReviewState>());
  const active = shallowRef<string>();
  const history = shallowRef<CommitAuditEntry[]>([]);
  let request: AbortController | undefined;

  function setState(id: string, state: CommitReviewState) {
    states.value = new Map(states.value).set(id, state);
  }
  const empty: CommitReviewState = {};
  function cancel() {
    request?.abort();
    request = undefined;
    if (active.value) setState(active.value, {});
    active.value = undefined;
  }
  function reset() {
    cancel();
    states.value = new Map();
  }
  function setHead(id?: string) {
    if (head.value !== id) reset();
    head.value = id;
  }
  async function review(commit = head.value) {
    if (!commit || request) return;
    const requestedModel = toValue(model);
    const previous = states.value.get(commit);
    if (
      previous?.report ||
      previous?.error ||
      history.value.some((entry) => entry.id === commit)
    )
      onManualRestart?.();
    const job = new AbortController();
    request = job;
    const { signal } = job;
    active.value = commit;
    setState(commit, { phase: "queued" });
    try {
      const queued = { repository, number, signal };
      const result = await queueSummary("queueCommit", queued, (track) => {
        setState(commit, { phase: "running" });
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
            track(event);
            const state = states.value.get(commit);
            if (event.kind === "files-listed")
              setState(commit, {
                phase: "running",
                fileCount: { checked: 0, total: event.total },
              });
            else if (event.kind === "synthesis")
              setState(commit, { phase: "running", synthesising: true });
            else if (event.kind === "file-start" && event.chunk)
              setState(commit, {
                ...state,
                chunk: { path: event.path, ...event.chunk },
              });
            else if (
              state?.fileCount &&
              (event.kind === "file-done" ||
                event.kind === "file-error" ||
                event.kind === "file-unavailable")
            ) {
              const { checked, total } = state.fileCount;
              setState(commit, {
                phase: "running",
                fileCount: { checked: checked + 1, total },
              });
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
      setState(commit, { report: displayed });
      history.value = [
        { id: commit, report, reviewedAt: report.reviewedAt },
        ...history.value,
      ];
      generated(displayed);
    } catch (error) {
      if (!signal.aborted)
        setState(commit, {
          error:
            error instanceof Error
              ? error.message
              : "Could not review this commit.",
        });
    } finally {
      if (request === job) {
        request = undefined;
        active.value = undefined;
      }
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
      return (head.value ? states.value.get(head.value) : undefined) ?? empty;
    },
    get states() {
      return states.value;
    },
    get active() {
      return active.value;
    },
    get phase() {
      return active.value ? states.value.get(active.value)?.phase : undefined;
    },
    get history() {
      return history.value;
    },
    get progressLabel() {
      const { phase, synthesising, fileCount, chunk } =
        states.value.get(active.value ?? "") ?? empty;
      if (!phase) return undefined;
      if (phase === "queued") return "Waiting to review the commit";
      if (synthesising) return "Writing the commit summary";
      if (chunk)
        return chunk.completed === chunk.total
          ? `Combining review of ${chunk.path}`
          : `Reviewing ${chunk.path}: ${chunk.completed} of ${chunk.total} blocks complete`;
      if (fileCount)
        return `Commit files checked: ${fileCount.checked} of ${fileCount.total}`;
      return "Loading commit changes";
    },
    markPrevious() {
      for (const [id, state] of states.value)
        if (state.report)
          setState(id, { report: { ...state.report, previous: true } });
    },
    restore(cached: ReviewedPullDetails["cached"], restoreCurrent: boolean) {
      history.value = cached?.commitHistory ?? [];
      const restored = restoreCurrent
        ? new Map<string, CommitReviewState>()
        : new Map(states.value);
      for (const { id, error, report } of cached?.commits ?? [])
        if (error || restoreCurrent)
          restored.set(id, error ? { error } : { report });
      const running = active.value && states.value.get(active.value);
      if (active.value && running) restored.set(active.value, running);
      states.value = restored;
    },
  };
}
