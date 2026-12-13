import type { Credentials } from "../contracts/account";
import type {
  AnalysisEngine,
  PullAssessments,
} from "../contracts/analysis-engine";
import type { BranchComparison, BranchReview } from "../contracts/branches";
import type { PullReport } from "../contracts/reports";
import { boundedPatch } from "../diff/preview";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { createFileAssessment } from "../review/files/assessment";
import { type ReviewLifetime, withReviewLifetime } from "../review/lifetime";
import { reviewModelSelection } from "../review/models/available";
import {
  validateReviewLength,
  validateReviewModelProfile,
} from "../review/models/policy";
import { reviewWithModels } from "../review/models/rubberduck";
import type { ChangeEvidence } from "../review/overview/evidence";
import { overviewGrouping } from "../review/overview/groups";
import { synthesisePull } from "../review/overview/synthesis";
import { displayOverviewSummary } from "../review/reports/overview-opening";
import { excludedFileCategory } from "../review/reports/risk";
import type { SessionReviewSlots } from "../review/scheduler";
import { branchTips, getBranchComparison } from "./comparison";
import { branchErrors } from "./errors";

export { getBranchComparison, listBranches } from "./comparison";

interface BranchRequest {
  grant: RepositoryGrant;
  credentials: Credentials;
  branch: unknown;
  revision: unknown;
  signal: AbortSignal;
  slots: SessionReviewSlots;
  model?: unknown;
  length?: unknown;
  guidance?: string;
}

function stale(): never {
  throw new StaleFileDiffError(branchErrors.stale);
}

async function assessComparison(
  engine: PullAssessments,
  comparison: BranchComparison,
  { credentials, slots, guidance }: BranchRequest,
  models: string[],
  length: ReturnType<typeof validateReviewLength>,
  { signal, stop }: ReviewLifetime,
): Promise<BranchReview> {
  const list = engine.availableModels?.bind(engine);
  const reviewers = reviewModelSelection(
    models,
    signal,
    credentials.mode === "github" && list
      ? () => slots.run(signal, list)
      : undefined,
  );
  const job = {
    engine,
    credentials,
    slots,
    signal,
    reviewers,
    length,
    guidance,
  };
  const { assessFile } = createFileAssessment(job);
  const eligible = comparison.files.items.filter(
    (file) => !excludedFileCategory(file.path),
  );
  const excluded = comparison.files.items.length - eligible.length;
  const changes: ChangeEvidence[] = [];
  const files: BranchReview["files"] = [];
  let next = 0;
  await slots.runFileWorkers(eligible.length, signal, async () => {
    try {
      while (next < eligible.length) {
        signal.throwIfAborted();
        const index = next++;
        const { patch, partial, ...file } = eligible[index];
        if (!patch || partial) {
          changes[index] = {
            ...file,
            unavailable: "No complete text diff is available for this file.",
          };
          continue;
        }
        const change = boundedPatch(file, patch);
        const report = await assessFile(
          change,
          patch,
          comparison.revision,
          undefined,
          comparison.head,
          () => [],
        );
        files[index] = { path: file.path, report };
        changes[index] = { ...file, patch, partial: false, review: report };
      }
    } catch (error) {
      stop(error);
      throw error;
    }
  });
  if (eligible.length && !files.length)
    throw new RepositoryError(branchErrors.incomplete);
  const overview = await synthesisePull(
    {
      title: "",
      description: "",
      files: comparison.files,
      commits: comparison.commits,
    },
    changes,
    async (evidence) => {
      const { value, ...panel } = await reviewWithModels<PullReport>(
        reviewers,
        slots,
        signal,
        (id, ...drafts) =>
          engine.summarisePull(
            credentials,
            evidence,
            signal,
            id,
            length,
            guidance,
            ...drafts,
          ),
        { reportModel: (draft) => draft.model },
      );
      return { ...value, ...panel };
    },
    signal,
    "branch",
    excluded,
    undefined,
    undefined,
    undefined,
    undefined,
    overviewGrouping(job, undefined),
  );
  return {
    revision: comparison.revision,
    overview: {
      ...overview,
      reviewedAt: Date.now(),
      summary: displayOverviewSummary(overview.summary, "branch"),
    },
    files: files.filter(Boolean),
  };
}

export async function reviewBranch(
  service: PullAssessments & Pick<AnalysisEngine, "withPullReview">,
  request: BranchRequest,
): Promise<BranchReview> {
  const { grant, credentials, branch, revision } = request;
  if (typeof revision !== "string" || !/^[0-9a-f]{64}$/u.test(revision))
    throw new RepositoryError("Invalid branch comparison revision.");
  const model = validateReviewModelProfile(request.model);
  const length = validateReviewLength(request.length);
  const models = model?.split(",") ?? [];
  return withReviewLifetime(request.signal, model, false, async (lifetime) => {
    const { signal } = lifetime;
    const comparison = await getBranchComparison(
      grant,
      credentials,
      branch,
      signal,
    );
    if (comparison.revision !== revision) return stale();
    if (!comparison.files.items.length)
      throw new RepositoryError(
        "The branch introduces no file changes against the default branch.",
      );
    const run = (engine: PullAssessments) =>
      assessComparison(engine, comparison, request, models, length, lifetime);
    const result = service.withPullReview
      ? await service.withPullReview(
          credentials,
          signal,
          run,
          models.length > 1,
        )
      : await run(service);
    const current = await branchTips(grant, credentials, branch, signal);
    if (
      current.head !== comparison.head ||
      current.base !== comparison.base ||
      current.defaultBranch !== comparison.defaultBranch
    )
      return stale();
    return result;
  });
}
