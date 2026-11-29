import type {
  ApiClient,
  CommitAuditEntry,
  PullReport,
  ReviewedPullDetails,
  ReviewLength,
} from "@workspace/core/contracts";
import { type MaybeRefOrGetter, shallowRef, toValue } from "vue";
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
  async function review(requestedModel: string | undefined, auto: boolean) {
    const commit = head.value;
    if (!commit || request) return;
    if (!auto && (current.value.report || current.value.error))
      onManualRestart?.();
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
          requestedModel,
          length,
          { concurrency: concurrency() },
        );
      });
      signal.throwIfAborted();
      if (result.findings || result.revision !== commit)
        throw new Error("The review did not match the selected commit.");
      const { revision: _, reviewedAt, ...report } = result;
      const displayed =
        requestedModel === toValue(model)
          ? report
          : { ...report, previous: true as const };
      current.value = { report: displayed };
      history.value = [{ id: commit, report, reviewedAt }, ...history.value];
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
      if (request === job) {
        request = undefined;
        automatic = false;
      }
    }
  }
  return {
    setHead,
    reset,
    review: () => review(toValue(model), false),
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
    reviewMissing() {
      if (!current.value.report && !current.value.error)
        void review(toValue(model), true);
    },
    reviewAfterOverview(requestedModel: string | undefined) {
      // Description progress and the final result announce the same overview.
      // A completed, failed or cancelled commit review must not be started twice.
      if (!followedOverview) void review(requestedModel, true);
    },
    cancelAutomatic() {
      if (automatic) cancel();
    },
  };
}
