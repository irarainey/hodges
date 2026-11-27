import type {
  ApiClient,
  PullReport,
  ReviewLength,
} from "@workspace/core/contracts";
import { computed, shallowReactive, shallowRef } from "vue";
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
  const states = shallowReactive(new Map<string, CommitReviewState>());
  const listed = shallowRef<readonly string[]>([]);
  const persisted = shallowRef(new Set<string>());
  const count = computed(() => {
    let active = false;
    let checked = 0;
    for (const id of listed.value) {
      const state = states.get(id);
      if (state?.phase) active = true;
      else if (state?.report || state?.error || persisted.value.has(id))
        checked++;
    }
    return active ? { checked, total: listed.value.length } : undefined;
  });
  const jobs = new Map<string, AbortController>();
  const automatic = shallowReactive(new Set<string>());
  async function review(commit: string, auto = false) {
    if (jobs.has(commit)) return;
    const request = new AbortController();
    const { signal } = request;
    jobs.set(commit, request);
    if (auto) automatic.add(commit);
    const report = states.get(commit)?.report;
    states.set(commit, { report, phase: "queued" });
    try {
      const result = await queueSummary(signal, () => {
        states.set(commit, { report, phase: "running" });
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
      states.set(commit, { report: result });
      generated(result);
    } catch (error) {
      if (!signal.aborted)
        states.set(commit, {
          report,
          error:
            error instanceof Error
              ? error.message
              : "Could not review this commit.",
        });
    } finally {
      if (jobs.get(commit) === request) {
        jobs.delete(commit);
        automatic.delete(commit);
      }
    }
  }
  function cancel(commit: string) {
    jobs.get(commit)?.abort();
    jobs.delete(commit);
    automatic.delete(commit);
    const report = states.get(commit)?.report;
    if (report) states.set(commit, { report });
    else states.delete(commit);
  }
  function dispose() {
    for (const commit of jobs.keys()) cancel(commit);
  }
  function reviewMissing(saved?: readonly string[]) {
    persisted.value = new Set(saved);
    for (const commit of listed.value) {
      const state = states.get(commit);
      // On reopen show saved reports. A newly completed PR review can also
      // replace display-only commit reports for the chosen review settings.
      if (
        (!state ||
          (saved && state.report?.previous && !state.phase && !state.error)) &&
        !persisted.value.has(commit)
      )
        void review(commit, true);
    }
  }
  function cancelAutomatic() {
    for (const commit of automatic) cancel(commit);
  }
  return {
    states,
    setListed(ids: readonly string[]) {
      listed.value = ids;
    },
    get count() {
      return count.value;
    },
    review,
    cancel,
    dispose,
    reviewMissing,
    cancelAutomatic,
    get remaining() {
      return automatic.size;
    },
  };
}
