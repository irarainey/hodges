import type { AnalysisEngine } from "../contracts/analysis-engine";
import type { BranchComparison } from "../contracts/branches";
import { isSuggestedPullTitle } from "../repository/create-pull";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { withReviewLifetime } from "../review/lifetime";
import { validateReviewModelProfile } from "../review/models/policy";
import { validateBranchRevision, verifyBranchComparison } from "./comparison";
import { branchErrors } from "./errors";
import type { BranchRequest } from "./review-job";
import { openBranchComparison } from "./saved-review";

function titleEvidence({ cached, commits, files }: BranchComparison) {
  const overview = cached?.overview?.summary.slice(0, 4000);
  return {
    overview,
    subjects: commits.items
      .slice(0, 30)
      .map(({ message }) => message.split("\n", 1)[0].slice(0, 160)),
    changes: files.items.slice(0, 40).map(({ path, status, patch }, index) => ({
      path: path.slice(0, 240),
      status,
      excerpt: !overview && index < 10 ? patch?.slice(0, 600) : undefined,
    })),
  };
}

export type PullTitleEvidence = ReturnType<typeof titleEvidence>;

export async function generatePullTitle(
  engine: Partial<Pick<AnalysisEngine, "titlePull">>,
  request: BranchRequest,
) {
  const { grant, credentials, branch, slots, targetBranch } = request;
  const revision = validateBranchRevision(request.revision);
  const titlePull = engine.titlePull?.bind(engine);
  if (!titlePull) throw new RepositoryError("Title generation is unavailable.");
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
      const title = await slots.run(signal, () =>
        titlePull(credentials, titleEvidence(comparison), signal, model),
      );
      signal.throwIfAborted();
      if (!isSuggestedPullTitle(title))
        throw new RepositoryError(
          "The model returned an invalid request title.",
        );
      await verifyBranchComparison(
        grant,
        credentials,
        comparison,
        signal,
        targetBranch,
      );
      return title;
    },
  );
}
