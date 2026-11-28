import type {
  ApiClient,
  CommitAuditEntry,
  PullReport,
  ReviewedPullDetails,
  ReviewLength,
} from "@workspace/core/contracts";
import { shallowRef } from "vue";
import { queueSummary } from "../api/summary-queue";

interface CommitReviewState {
  report?: PullReport;
  error?: string;
  phase?: "queued" | "running";
}

export function createCommitReviews(
  api: Pick<ApiClient, "summarisePull">,
  repository: string,
  number: number,
  model: string | undefined,
  length: ReviewLength,
  concurrency: () => number,
  generated: (report: PullReport) => void,
) {
  const head = shallowRef<string>();
  const current = shallowRef<CommitReviewState>({});
  const history = shallowRef<CommitAuditEntry[]>([]);
  const errors = shallowRef(new Map<string, string>());
  let request: AbortController | undefined;
  let automatic = false;
  let followedOverview = false;

  function cancel() {
    request?.abort();
    request = undefined;
    automatic = false;
    if (current.value.phase) current.value = {};
  }
  function reset() {
    cancel();
    followedOverview = false;
    current.value = {};
  }
  function setHead(id?: string) {
    if (head.value !== id) reset();
    head.value = id;
  }
  async function review(auto = false) {
    const commit = head.value;
    if (!commit || request) return;
    followedOverview = true;
    const job = new AbortController();
    request = job;
    automatic = auto;
    const { signal } = job;
    current.value = { phase: "queued" };
    try {
      const result = await queueSummary(signal, () => {
        current.value = { phase: "running" };
        return api.summarisePull(
          repository,
          number,
          signal,
          { commit },
          model,
          length,
          { concurrency: concurrency() },
        );
      });
      signal.throwIfAborted();
      if (result.findings || result.revision !== commit)
        throw new Error("The review did not match the selected commit.");
      const { revision: _, reviewedAt, ...report } = result;
      current.value = { report };
      history.value = [{ id: commit, report, reviewedAt }, ...history.value];
      generated(report);
    } catch (error) {
      if (!signal.aborted)
        current.value = {
          error:
            error instanceof Error
              ? error.message
              : "Could not review this commit.",
        };
    } finally {
      if (request === job) {
        request = undefined;
        automatic = false;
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
      return current.value;
    },
    get history() {
      return history.value;
    },
    get errors() {
      return errors.value;
    },
    get count() {
      return current.value.phase ? { checked: 0, total: 1 } : undefined;
    },
    get remaining() {
      return current.value.phase && automatic ? 1 : 0;
    },
    restore(cached: ReviewedPullDetails["cached"], restoreCurrent: boolean) {
      history.value = cached?.commitHistory ?? [];
      errors.value = new Map(
        cached?.commits?.flatMap(({ id, error }) =>
          error ? [[id, error] as const] : [],
        ),
      );
      const saved = cached?.commits?.find(({ id }) => id === head.value);
      if (saved?.error) {
        cancel();
        current.value = { error: saved.error };
      } else if (restoreCurrent && !request)
        current.value = { report: saved?.report };
    },
    reviewMissing() {
      if (!current.value.report && !current.value.error) void review(true);
    },
    reviewAfterOverview() {
      // Description progress and the final result announce the same overview.
      // A completed, failed or cancelled commit review must not be started twice.
      if (!followedOverview) void review(true);
    },
    cancelAutomatic() {
      if (automatic) cancel();
    },
  };
}
