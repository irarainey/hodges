import type {
  ApiClient,
  PullReport,
  ReviewLength,
} from "@workspace/core/contracts";
import { shallowReactive } from "vue";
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
  const jobs = new Map<string, AbortController>();
  async function review(commit: string) {
    if (jobs.has(commit)) return;
    const request = new AbortController();
    const { signal } = request;
    jobs.set(commit, request);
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
      if (!("rationale" in result) || result.revision !== commit)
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
      if (jobs.get(commit) === request) jobs.delete(commit);
    }
  }
  function cancel(commit: string) {
    jobs.get(commit)?.abort();
    jobs.delete(commit);
    const report = states.get(commit)?.report;
    if (report) states.set(commit, { report });
    else states.delete(commit);
  }
  function dispose() {
    for (const commit of jobs.keys()) cancel(commit);
  }
  return { states, review, cancel, dispose };
}
