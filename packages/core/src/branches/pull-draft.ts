import type { AnalysisEngine } from "../contracts/analysis-engine";
import { isPullDraft } from "../repository/create-pull";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { withReviewLifetime } from "../review/lifetime";
import { validateReviewModelProfile } from "../review/models/policy";
import { validateBranchRevision, verifyBranchComparison } from "./comparison";
import { branchErrors } from "./errors";
import type { BranchRequest } from "./review-job";
import { openBranchComparison } from "./saved-review";

export async function generatePullDraft(
  engine: Partial<Pick<AnalysisEngine, "draftPull">>,
  request: BranchRequest,
) {
  const { grant, credentials, branch, slots, targetBranch } = request;
  const revision = validateBranchRevision(request.revision);
  const draftPull = engine.draftPull?.bind(engine);
  if (!draftPull) throw new RepositoryError("Request drafting is unavailable.");
  const model = validateReviewModelProfile(request.model)?.split(",")[0];
  return withReviewLifetime(
    request.signal,
    model,
    false,
    async ({ signal }) => {
      const comparison = await openBranchComparison(
        grant,
        credentials,
        branch,
        signal,
        { ...request, chats: undefined },
      );
      signal.throwIfAborted();
      if (
        comparison.revision !== revision ||
        comparison.head === comparison.mergeBase
      )
        throw new StaleFileDiffError(branchErrors.stale);
      const overview = comparison.cached?.overview?.summary;
      if (!overview)
        throw new StaleFileDiffError(
          "Refresh the branch and complete its overview before creating a request.",
        );
      const draft = await slots.run(signal, () =>
        draftPull(credentials, overview, signal, model),
      );
      signal.throwIfAborted();
      if (!isPullDraft(draft))
        throw new RepositoryError(
          "The model returned an invalid title or description.",
        );
      await verifyBranchComparison(
        grant,
        credentials,
        comparison,
        signal,
        targetBranch,
      );
      return draft;
    },
  );
}
