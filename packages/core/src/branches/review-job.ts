import type { Credentials } from "../contracts/account";
import type {
  AnalysisEngine,
  PullAssessments,
} from "../contracts/analysis-engine";
import type { BranchComparison } from "../contracts/branches";
import type { CachedFileReport, PullReport } from "../contracts/reports";
import type {
  ReviewGuidance,
  ReviewLength,
  ReviewProgress,
} from "../contracts/review-options";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { type ReviewLifetime, withReviewLifetime } from "../review/lifetime";
import {
  type Reviewers,
  reviewModelSelection,
} from "../review/models/available";
import type { SessionReviewSlots } from "../review/scheduler";
import { branchChatContexts } from "./chat-contexts";
import { getBranchComparison, verifyBranchComparison } from "./comparison";
import { branchErrors } from "./errors";
import {
  type BranchReviewSettings,
  branchReviewCache,
  branchSettings,
} from "./saved-review";

export type BranchService = PullAssessments &
  Pick<AnalysisEngine, "withPullReview">;

export interface BranchRequest extends BranchReviewSettings {
  grant: RepositoryGrant;
  credentials: Credentials;
  branch: unknown;
  revision: unknown;
  signal: AbortSignal;
  slots: SessionReviewSlots;
  overviewOnly?: unknown;
  progress?: (event: ReviewProgress) => void | Promise<void>;
}

export interface BranchJob extends ReviewLifetime {
  chats?: ReturnType<typeof branchChatContexts>;
  engine: PullAssessments;
  credentials: Credentials;
  comparison: BranchComparison;
  reviewers: Reviewers;
  slots: SessionReviewSlots;
  guidance?: ReviewGuidance;
  length: ReviewLength;
  progress: (event: ReviewProgress) => Promise<void>;
  overviewOnly: boolean;
  prior?: ReadonlyMap<string, CachedFileReport>;
  saveFiles?: (files: CachedFileReport[]) => Promise<void>;
}

export async function withBranchJob<T>(
  service: BranchService,
  request: BranchRequest,
  path: string | undefined,
  assess: (
    job: BranchJob,
  ) => Promise<{ result: T; files: CachedFileReport[]; overview?: PullReport }>,
): Promise<T> {
  const { grant, credentials, revision, branch, slots, guidance } = request;
  if (typeof revision !== "string" || !/^[0-9a-f]{64}$/u.test(revision))
    throw new RepositoryError("Invalid branch comparison revision.");
  if (
    request.overviewOnly !== undefined &&
    (request.overviewOnly !== true || path !== undefined)
  )
    throw new RepositoryError("Invalid overview-only review request.");
  const overviewOnly = request.overviewOnly === true;
  const settings = branchSettings(request);
  const { model, length } = settings;
  const models = model?.split(",") ?? [];
  return withReviewLifetime(
    request.signal,
    model,
    path !== undefined,
    async (lifetime) => {
      const { signal } = lifetime;
      if (typeof branch === "string" && branch === request.targetBranch?.())
        throw new StaleFileDiffError(branchErrors.stale);
      const comparison = await getBranchComparison(
        grant,
        credentials,
        branch,
        signal,
        request.targetBranch,
      );
      signal.throwIfAborted();
      if (comparison.revision !== revision)
        throw new StaleFileDiffError(branchErrors.stale);
      if (!comparison.files.items.length)
        throw new RepositoryError(
          comparison.files.truncated
            ? "The branch file list is incomplete. Refresh the comparison before reviewing it."
            : "The branch introduces no file changes against the default branch.",
        );
      if (path !== undefined) {
        const selected = comparison.files.items.find(
          (file) => file.path === path,
        );
        if (!selected)
          throw new RepositoryError(
            "Select a changed file from this branch comparison.",
          );
        if (!selected.patch || selected.partial)
          throw new RepositoryError(branchErrors.unavailable);
      }
      const cache = branchReviewCache(
        grant.url,
        credentials,
        comparison,
        settings,
      )?.begin(
        path !== undefined ? "file" : overviewOnly ? "overview" : "all",
        path,
      );
      if (overviewOnly && !cache)
        throw new RepositoryError(branchErrors.missingReports);
      const verify = () =>
        verifyBranchComparison(
          grant,
          credentials,
          comparison,
          signal,
          request.targetBranch,
        );
      const progress = async (event: ReviewProgress) => {
        signal.throwIfAborted();
        if (!overviewOnly || event.kind === "synthesis") {
          try {
            await request.progress?.({ ...event, revision });
          } catch (error) {
            lifetime.stop(error);
            throw error;
          }
        }
        signal.throwIfAborted();
      };
      const run = (engine: PullAssessments) => {
        const list = engine.availableModels?.bind(engine);
        return assess({
          ...lifetime,
          chats:
            request.chats &&
            branchChatContexts(request.chats, grant.url, comparison),
          engine,
          credentials,
          comparison,
          slots,
          length,
          guidance,
          progress,
          overviewOnly,
          reviewers: reviewModelSelection(
            models,
            signal,
            credentials.mode === "github" && list
              ? () => slots.run(signal, list)
              : undefined,
          ),
          prior: cache?.prior,
          saveFiles:
            cache && !overviewOnly && path === undefined
              ? async (files) => {
                  // Keep completed, verified file work available even if synthesis fails.
                  await verify();
                  signal.throwIfAborted();
                  cache.save(files);
                }
              : undefined,
        });
      };
      const outcome = service.withPullReview
        ? await service.withPullReview(
            credentials,
            signal,
            run,
            models.length > 1,
          )
        : await run(service);
      await verify();
      signal.throwIfAborted();
      cache?.save(outcome.files, outcome.overview);
      return outcome.result;
    },
  );
}
