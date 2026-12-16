import type { ReviewCheckpoints } from "../cache/review-checkpoints";
import type { Credentials } from "../contracts/account";
import type {
  AnalysisEngine,
  PullAssessments,
} from "../contracts/analysis-engine";
import type { BranchComparison, BranchFileBatch } from "../contracts/branches";
import type { CachedFileReport, PullReport } from "../contracts/reports";
import type {
  ReviewGuidance,
  ReviewLength,
  ReviewProgress,
} from "../contracts/review-options";
import { trackWork } from "../observability/activity-log";
import {
  recordReviewRequest,
  recordReviewResult,
  recordSelectedModels,
} from "../observability/host-diagnostics";
import {
  firstFileReady,
  measureReview,
  recordReviewedFile,
  recordReviewFileList,
  recordReviewMetric,
} from "../observability/review-metrics";
import { withSourceReadPhase } from "../observability/source-read-metrics";
import type { RepositoryGrant } from "../repository/address";
import {
  RepositoryError,
  ReviewSupersededError,
  StaleFileDiffError,
} from "../repository/errors";
import type { ReviewJob } from "../review/job";
import { type ReviewLifetime, withReviewLifetime } from "../review/lifetime";
import {
  type Reviewers,
  reviewModelSelection,
} from "../review/models/available";
import type { SessionReviewSlots } from "../review/scheduler";
import { branchChatContexts } from "./chat-contexts";
import {
  getBranchComparison,
  verifyBranchComparison,
  verifyDeferredBranchFiles,
} from "./comparison";
import { branchErrors } from "./errors";
import {
  type BranchReviewSettings,
  branchReviewCache,
  branchReviewProfile,
  branchSettings,
} from "./saved-review";

export type BranchService = PullAssessments &
  Pick<AnalysisEngine, "withPullReview">;

export interface BranchRequest
  extends BranchReviewSettings,
    Pick<ReviewJob["execution"], "activity" | "metrics"> {
  grant: RepositoryGrant;
  credentials: Credentials;
  branch: unknown;
  revision: unknown;
  signal: AbortSignal;
  slots: SessionReviewSlots;
  checkpoints?: ReviewCheckpoints;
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
  prepareGroups(): Promise<
    ReturnType<ReviewCheckpoints["overview"]> | undefined
  >;
  saveFiles?: (batch: BranchFileBatch) => Promise<void>;
}

// Cache writers are acquired after the provider read. Also order same-file jobs
// at request time so a slow snapshot cannot claim a writer after its replacement.
const activeFiles = new WeakMap<
  SessionReviewSlots,
  Map<string, ReviewLifetime["stop"]>
>();

export async function withBranchJob<T>(
  service: BranchService,
  request: BranchRequest,
  path: string | undefined,
  assess: (
    job: BranchJob,
  ) => Promise<BranchFileBatch & { result: T; overview?: PullReport }>,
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
  const file = path !== undefined;
  return measureReview(
    () => {
      recordReviewRequest(
        file ? "branch-file" : overviewOnly ? "branch-overview-only" : "branch",
        false,
      );
      recordSelectedModels(models, credentials);
      recordReviewMetric("concurrencyLimit", slots.capacity);
      recordReviewMetric("modelCount", models.length || 1);
      return withReviewLifetime(
        request.signal,
        model,
        file,
        async (lifetime) => {
          if (!file || typeof branch !== "string") return execute(lifetime);
          const key = JSON.stringify([
            grant.url,
            branch,
            revision,
            path,
            ...branchReviewProfile(credentials, settings),
          ]);
          const active =
            activeFiles.get(slots) ?? new Map<string, ReviewLifetime["stop"]>();
          activeFiles.set(slots, active);
          active.get(key)?.(new ReviewSupersededError(branchErrors.superseded));
          active.set(key, lifetime.stop);
          try {
            return await execute(lifetime);
          } finally {
            if (active.get(key) === lifetime.stop) active.delete(key);
          }
        },
      );
    },
    request.metrics,
    request.activity,
    request.signal,
  );
  async function execute(lifetime: ReviewLifetime) {
    const { signal } = lifetime;
    if (typeof branch === "string" && branch === request.targetBranch?.())
      throw new StaleFileDiffError(branchErrors.stale);
    const comparison = await trackWork(
      request.activity,
      "readReviewSnapshot",
      signal,
      () =>
        withSourceReadPhase("snapshot", () =>
          getBranchComparison(
            grant,
            credentials,
            branch,
            signal,
            request.targetBranch,
            path,
          ),
        ),
    );
    signal.throwIfAborted();
    if (comparison.revision !== revision)
      throw new StaleFileDiffError(branchErrors.stale);
    recordReviewMetric("commitsListed", comparison.commits.items.length);
    recordReviewMetric(
      "commitListTruncated",
      Number(comparison.commits.truncated),
    );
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
      recordReviewFileList(Number(!!selected), 0, false);
      if (!selected)
        throw new RepositoryError(
          "Select a changed file from this branch comparison.",
        );
      if (!selected.patch || selected.partial) {
        recordReviewMetric("filesUnavailable");
        throw new RepositoryError(branchErrors.unavailable);
      }
    }
    const saved = branchReviewCache(
      grant.url,
      credentials,
      comparison,
      settings,
    );
    if (overviewOnly && saved) {
      await withSourceReadPhase("fileEvidence", () =>
        verifyDeferredBranchFiles(
          grant,
          credentials,
          comparison,
          saved.savedPaths(),
          signal,
        ),
      );
      signal.throwIfAborted();
    }
    const cache = saved?.begin(
      path !== undefined ? "file" : overviewOnly ? "overview" : "all",
      path,
    );
    if (overviewOnly && !cache)
      throw new RepositoryError(branchErrors.missingReports);
    const verify = () =>
      withSourceReadPhase("freshness", () =>
        verifyBranchComparison(
          grant,
          credentials,
          comparison,
          signal,
          request.targetBranch,
        ),
      );
    const progress = async (event: ReviewProgress) => {
      signal.throwIfAborted();
      if (
        !overviewOnly ||
        event.kind === "synthesis" ||
        event.kind === "model-calls"
      ) {
        try {
          await request.progress?.({ ...event, revision: comparison.revision });
        } catch (error) {
          lifetime.stop(error);
          throw error;
        }
      }
      signal.throwIfAborted();
    };
    if (request.progress) slots.trackCalls(lifetime, progress);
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
        prepareGroups: async () => {
          // A full review with storage just checked both tips before saving its files.
          if (!cache || overviewOnly) await verify();
          signal.throwIfAborted();
          return request.checkpoints?.overview(grant.url, [
            comparison.branch,
            comparison.defaultBranch,
          ]);
        },
        saveFiles:
          cache && !overviewOnly && path === undefined
            ? async (batch) => {
                // Keep completed, verified file work available even if synthesis fails.
                await verify();
                signal.throwIfAborted();
                cache.save(batch);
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
    cache?.save(outcome, outcome.overview);
    if (outcome.overview) {
      recordReviewResult(outcome.overview);
      if (outcome.overview.changeCount !== undefined)
        recordReviewMetric("overviewChangeCount", outcome.overview.changeCount);
    } else if (file) {
      const { report } = outcome.files[0];
      firstFileReady();
      recordReviewedFile(report);
      recordReviewResult(report);
    }
    return outcome.result;
  }
}
