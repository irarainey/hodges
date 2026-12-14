import type { BranchFile } from "../contracts/branches";
import type { CachedFileReport } from "../contracts/reports";
import { boundedPatch } from "../diff/preview";
import { recordHandledException } from "../observability/host-diagnostics";
import {
  firstFileReady,
  recordFileCacheMiss,
  recordReviewedFile,
  recordReviewFileList,
  recordReviewMetric,
  withReviewFile,
} from "../observability/review-metrics";
import { RepositoryError } from "../repository/errors";
import { createFileAssessment } from "../review/files/assessment";
import type { ChangeEvidence } from "../review/overview/evidence";
import {
  ReviewError,
  ReviewModelsUnavailableError,
} from "../review/reports/errors";
import { excludedFileCategory, overallRisk } from "../review/reports/risk";
import { branchErrors } from "./errors";
import type { BranchJob } from "./review-job";

export function branchFileAssessment(job: BranchJob) {
  const { assessFile } = createFileAssessment(job);
  return async ({
    patch,
    partial,
    fingerprint,
    ...file
  }: BranchFile): Promise<CachedFileReport> => {
    if (!patch || partial || !fingerprint)
      throw new RepositoryError(branchErrors.unavailable);
    const change = boundedPatch(file, patch);
    const assessed = await assessFile(
      change,
      patch,
      job.comparison.revision,
      undefined,
      undefined,
      () => [],
    );
    job.signal.throwIfAborted();
    const report = { ...assessed, reviewedHead: job.comparison.head };
    const result = { path: file.path, fingerprint, report };
    return job.chats?.file(result) ?? result;
  };
}

export async function assessBranchFiles(job: BranchJob) {
  const { signal, comparison, progress } = job;
  const assess = branchFileAssessment(job);
  const eligible = comparison.files.items.filter(
    (file) => !excludedFileCategory(file.path),
  );
  const excluded = comparison.files.items.length - eligible.length;
  recordReviewFileList(
    comparison.files.items.length,
    excluded,
    comparison.files.truncated,
  );
  const changes: ChangeEvidence[] = [];
  const results: CachedFileReport[] = [];
  const retained: CachedFileReport[] = [];
  let next = 0;
  let failure: ReviewError | undefined;
  async function processFile(index: number) {
    const entry = eligible[index];
    const { patch, partial, fingerprint, deferred, fullChangedLines, ...file } =
      entry;
    const saved = job.prior?.get(file.path);
    const verifiedDeferred =
      job.overviewOnly &&
      !!deferred &&
      !!saved &&
      saved.fingerprint === fingerprint &&
      fullChangedLines !== undefined;
    if ((!patch || partial) && !verifiedDeferred) {
      recordReviewMetric("filesUnavailable");
      const reason = deferred
        ? branchErrors.deferred
        : branchErrors.unavailable;
      changes[index] = { ...file, unavailable: reason };
      await progress({ kind: "file-unavailable", path: file.path, reason });
      return;
    }
    let result: CachedFileReport;
    if (job.overviewOnly) {
      if (!saved || saved.fingerprint !== fingerprint) {
        recordFileCacheMiss(!!saved);
        recordReviewMetric("filesFailed");
        throw new RepositoryError(branchErrors.missingReports);
      }
      recordReviewMetric("fileCacheHits");
      result = job.chats?.file(saved) ?? saved;
    } else {
      recordReviewMetric("fileCacheNotChecked");
      await progress({ kind: "file-start", path: file.path });
      try {
        result = await assess(entry);
      } catch (error) {
        signal.throwIfAborted();
        recordReviewMetric("filesFailed");
        const notifying = progress({
          kind: "file-error",
          path: file.path,
          message:
            error instanceof ReviewError || error instanceof RepositoryError
              ? error.message
              : "Could not review this file.",
        });
        if (
          !(error instanceof ReviewError) ||
          error instanceof ReviewModelsUnavailableError
        ) {
          job.stop(error);
          await notifying;
          throw error;
        }
        await notifying;
        recordHandledException("file-review", error);
        failure ??= error;
        changes[index] = { ...file, reviewFailed: true, partial };
        if (saved) retained[index] = job.chats?.file(saved) ?? saved;
        return;
      }
    }
    results[index] = result;
    // The independently reviewed patch can exceed the remaining overview
    // budget. Include its checked assessment and line count, not invented text.
    changes[index] = {
      ...file,
      patch: patch ?? "",
      partial,
      review: result.report,
      ...(verifiedDeferred && { fullChangedLines }),
    };
    firstFileReady();
    recordReviewedFile(result.report);
    await progress({ kind: "file-done", file: result });
  }
  await progress({ kind: "files-listed", total: eligible.length });
  await job.slots.runFileWorkers(eligible.length, signal, async () => {
    try {
      while (next < eligible.length) {
        signal.throwIfAborted();
        const index = next++;
        await withReviewFile(index + 1, () => processFile(index));
      }
    } catch (error) {
      job.stop(error);
      throw error;
    }
  });
  const files = results.filter(Boolean);
  if (
    failure &&
    !files.some((file) => overallRisk(file.report.scores) !== "unrated")
  )
    throw failure;
  if (eligible.length && !files.length)
    throw new RepositoryError(
      eligible.some((file) => file.deferred)
        ? branchErrors.noRetainedDiffs
        : branchErrors.incomplete,
    );
  const retainedFiles = retained.filter(Boolean);
  const batch = { files, ...(retainedFiles.length && { retainedFiles }) };
  if (files.length) await job.saveFiles?.(batch);
  return { changes, batch, excluded };
}
