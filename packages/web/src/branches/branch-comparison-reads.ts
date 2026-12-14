import type {
  ApiClient,
  BranchComparison,
  ReviewLength,
} from "@workspace/core/contracts";
import { shallowReactive } from "vue";
import type { RefreshExpectation } from "./branch-updates";

// A card action owns its comparison read even if the user opens a different pane.
export function createComparisonReads(
  api: ApiClient,
  repository: string,
  preferences: { reviewModel?: string; reviewLength: ReviewLength },
) {
  async function compare(
    branch: string,
    signal: AbortSignal,
    expected?: RefreshExpectation,
  ) {
    const data = await api.getBranchComparison(
      repository,
      branch,
      signal,
      preferences.reviewModel,
      preferences.reviewLength,
    );
    signal.throwIfAborted();
    if (data.branch !== branch)
      throw new Error(
        "The comparison is for another branch. Refresh to try again.",
      );
    if (expected?.head !== undefined && data.head !== expected.head) {
      // Another push may have landed between the ref check and the comparison.
      const latest = await api.getBranchHead(repository, branch, signal);
      signal.throwIfAborted();
      if (data.head !== latest.head)
        throw new Error(
          "The branch moved during refresh. Refresh again to check its latest commit.",
        );
    }
    if (
      expected?.target &&
      (data.base !== expected.target.head ||
        data.defaultBranch !== expected.target.name)
    ) {
      const latest = await api.getBranchTarget(repository, signal);
      signal.throwIfAborted();
      if (data.base !== latest.head || data.defaultBranch !== latest.name)
        throw new Error(
          "The comparison target moved during refresh. Refresh again to check the latest changes.",
        );
    }
    return data;
  }
  const pending = shallowReactive(
    new Map<
      string,
      { request: AbortController; result: Promise<BranchComparison> }
    >(),
  );
  function cancel(name: string) {
    pending.get(name)?.request.abort();
    pending.delete(name);
  }
  return {
    compare,
    pending,
    cancel,
    clear() {
      for (const name of pending.keys()) cancel(name);
    },
    async review(
      name: string,
      accept: (data: BranchComparison) => void,
      fail: (cause: unknown) => void,
    ) {
      if (pending.has(name)) return;
      const request = new AbortController();
      const result = compare(name, request.signal);
      pending.set(name, { request, result });
      try {
        const data = await result;
        if (!request.signal.aborted) accept(data);
      } catch (cause) {
        if (!request.signal.aborted) fail(cause);
      } finally {
        if (pending.get(name)?.request === request) pending.delete(name);
      }
    },
  };
}
