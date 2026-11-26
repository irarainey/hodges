import type {
  ApiClient,
  PullReport,
  ReviewLength,
  ReviewResult,
} from "@workspace/core/contracts";
import { shallowReactive } from "vue";
import { queueSummary } from "../api/summary-queue";

export interface PullReviewState {
  level?: PullReport["level"];
  report?: PullReport;
  phase?: "files" | "queued" | "running";
  error?: string;
}

// The queue and detail pane share requests for this repository and review profile.
export function createPullReviews(
  api: Pick<ApiClient, "summarisePull">,
  repository: string,
  model: string | undefined,
  generated: (result: ReviewResult, number: number) => void,
  prepare?: (number: number, signal: AbortSignal) => Promise<void>,
  length?: ReviewLength,
) {
  const states = shallowReactive(new Map<number, PullReviewState>());
  const jobs = new Map<number, AbortController>();

  function update(number: number, patch: PullReviewState) {
    states.set(number, { ...states.get(number), ...patch });
  }
  function loadPage() {
    for (const number of states.keys()) {
      if (!jobs.has(number)) states.delete(number);
    }
  }
  function cancel(number: number, request = jobs.get(number)) {
    if (!request || jobs.get(number) !== request) return;
    request.abort();
    jobs.delete(number);
    update(number, { phase: undefined });
  }
  async function review(number: number, request = new AbortController()) {
    if (jobs.has(number)) return;
    jobs.set(number, request);
    update(number, { phase: "queued", error: undefined });
    try {
      if (prepare) {
        update(number, { phase: "files" });
        await prepare(number, request.signal);
        request.signal.throwIfAborted();
        update(number, { phase: "queued" });
      }
      const result = await queueSummary(request.signal, () => {
        update(number, { phase: "running" });
        return api.summarisePull(
          repository,
          number,
          request.signal,
          undefined,
          model,
          length,
        );
      });
      request.signal.throwIfAborted();
      const { fileReviews, revision, ...report } = result;
      update(number, { report, level: report.level });
      generated(result, number);
    } catch (cause) {
      if (!request.signal.aborted)
        update(number, {
          error:
            cause instanceof Error
              ? cause.message
              : "Could not review this PR.",
        });
    } finally {
      if (jobs.get(number) === request) {
        jobs.delete(number);
        update(number, { phase: undefined });
      }
    }
  }
  function dispose() {
    for (const number of jobs.keys()) cancel(number);
  }
  return { states, update, loadPage, review, cancel, dispose };
}
