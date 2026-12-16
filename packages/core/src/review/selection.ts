import type {
  AnalysisEngine,
  PullAssessments,
} from "../contracts/analysis-engine";
import { snapshotChange } from "../diff/snapshot-change";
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
  withReviewFile,
} from "../observability/review-metrics";
import { withSourceReadPhase } from "../observability/source-read-metrics";
import { isChangedFilePath } from "../pulls/changed-file-path";
import { selectedFile } from "../pulls/changed-files";
import { RepositoryError, StaleFileDiffError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import { createFileAssessment } from "./files/assessment";
import { type ReviewJob, type ReviewRequest, warmReviewRuntime } from "./job";
import { type ReviewLifetime, withReviewLifetime } from "./lifetime";
import { reviewModelSelection } from "./models/available";
import { validateReviewModelProfile } from "./models/policy";
import { assessPull } from "./overview/assessment";
import { ReviewError, ReviewTimeoutError } from "./reports/parse";
import { excludedFileCategory } from "./reports/risk";
import { SessionReviewSlots } from "./scheduler";

async function readSelectedChange(
  { grant, credentials, number, signal, execution, cache }: ReviewJob,
  path: string,
  fingerprint: string,
) {
  const selected = await withSourceReadPhase("snapshot", () =>
    selectedFile(grant, credentials, number, path, signal, cache?.sourceStore),
  );
  const prepared = await execution.prepared?.azurePreviews.take(
    selected,
    fingerprint,
    signal,
  );
  const { completePatch, ...change } =
    prepared ?? (await snapshotChange(selected, signal, true));
  if (change.kind !== "patch") throw new ReviewError(change.reason);
  if (change.fingerprint !== fingerprint) throw new StaleFileDiffError();
  const verify =
    selected.ctx.gitlab || change.partial || prepared
      ? () => withSourceReadPhase("freshness", selected.verifyRevision)
      : undefined;
  return { selected, completePatch, change, verify };
}

export function summariseSelection(
  service: PullAssessments & Pick<AnalysisEngine, "withPullReview">,
  { commit, selection, execution = {}, ...request }: ReviewRequest,
) {
  const { grant, credentials, number, signal, cache, model, length, guidance } =
    request;
  if (
    commit !== undefined &&
    (!isGitObjectId(commit) || selection !== undefined)
  )
    throw new RepositoryError("Select a single commit from the pull request.");
  const sha = commit;
  const resume = execution.resumeDescription;
  if (
    execution.overviewOnly !== undefined &&
    (execution.overviewOnly !== true ||
      sha ||
      selection !== undefined ||
      resume !== undefined ||
      execution.fresh)
  )
    throw new RepositoryError("Invalid overview-only review request.");
  if (
    resume !== undefined &&
    (!/^[a-f0-9]{64}$/.test(resume) || sha || selection !== undefined)
  )
    throw new RepositoryError("Invalid title and description check request.");
  const models = validateReviewModelProfile(model)?.split(",") ?? [];
  async function run(engine: PullAssessments, lifetime: ReviewLifetime) {
    const { signal } = lifetime;
    const slots = execution.slots ?? new SessionReviewSlots();
    if (execution.progress) slots.trackCalls(lifetime, execution.progress);
    if (execution.concurrency !== undefined)
      slots.setLimit(execution.concurrency);
    recordReviewMetric("concurrencyLimit", slots.capacity);
    recordReviewMetric("modelCount", models.length || 1);
    const list = engine.availableModels?.bind(engine);
    const job = {
      ...request,
      execution,
      ...lifetime,
      engine,
      sha,
      resume,
      slots,
      models,
      reviewers: reviewModelSelection(
        models,
        signal,
        credentials.mode === "github" && list
          ? () => slots.run(signal, list)
          : undefined,
      ),
    };
    const files = createFileAssessment(job);
    if (selection === undefined) {
      const report = await assessPull(job, files, fresh);
      recordReviewResult(report);
      return report;
    }
    const { assessFile } = files;
    if (
      !selection ||
      typeof selection !== "object" ||
      !("path" in selection) ||
      !("fingerprint" in selection) ||
      typeof selection.fingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(selection.fingerprint)
    )
      throw new RepositoryError("Invalid file review request.");
    if (!isChangedFilePath(selection.path))
      throw new RepositoryError("Invalid changed file path.");
    if (excludedFileCategory(selection.path))
      throw new RepositoryError("This file type is excluded from review.");
    recordReviewFileList(1, 0, false);
    const checkRead = cache?.guardRead(grant.url, number);
    const { path, fingerprint } = selection;
    const [{ selected, completePatch, change, verify }] = await Promise.all([
      withSourceReadPhase("fileEvidence", () =>
        readSelectedChange(job, path, fingerprint),
      ),
      warmReviewRuntime(job),
    ]);
    signal.throwIfAborted();
    checkRead?.({ revision: change.revision });
    const save = cache?.fileWriter(
      grant.url,
      number,
      change.revision,
      model,
      length,
      guidance,
    );
    const tip = selected.ctx.pr.head;
    const head =
      selected.ctx.github && tip && typeof tip === "object" && "sha" in tip
        ? tip.sha
        : selected.entry.after;
    recordReviewMetric("fileCacheNotChecked");
    const report = await withReviewFile(1, () =>
      assessFile(
        change,
        completePatch,
        selected.revision,
        selected.ctx,
        typeof head === "string" ? head : undefined,
        selected.relatedEntries,
        undefined,
        undefined,
        verify,
      ),
    );
    signal.throwIfAborted();
    const overviewCurrent = save?.({
      path: change.path,
      fingerprint: change.fingerprint,
      report,
    });
    firstFileReady();
    recordReviewedFile(report);
    recordReviewResult(report);
    return overviewCurrent
      ? { ...report, overviewCurrent: true as const }
      : report;
  }
  const fresh =
    execution.fresh === true && !resume && !sha && selection === undefined;
  const scope = execution.overviewOnly
    ? "overview"
    : resume
      ? "description"
      : sha
        ? "commit"
        : selection === undefined
          ? "pull"
          : "file";
  const execute = (signal: AbortSignal) => {
    if (selection === undefined && !resume && !execution.overviewOnly)
      cache?.clearCurrentCommit(grant.url, number, sha);
    return measureReview(
      () => {
        recordReviewRequest(
          scope === "pull"
            ? "whole"
            : scope === "overview"
              ? "overview-only"
              : scope,
          execution.fresh === true,
        );
        recordSelectedModels(models, credentials);
        return withReviewLifetime(
          signal,
          model,
          selection !== undefined,
          (lifetime) =>
            service.withPullReview
              ? service.withPullReview(
                  credentials,
                  lifetime.signal,
                  (engine) => run(engine, lifetime),
                  models.length > 1,
                )
              : run(service, lifetime),
        );
      },
      execution.metrics,
      execution.activity,
      signal,
    );
  };
  const result = cache
    ? cache.runReview(grant.url, number, scope, fresh, signal, execute)
    : execute(signal);
  return result.catch((error: unknown) => {
    if (
      signal.aborted &&
      signal.reason instanceof Error &&
      signal.reason.name === "TimeoutError"
    )
      throw new ReviewTimeoutError();
    throw error;
  });
}

export { openReviewedPull } from "./open-pull";
