import type { BranchReview } from "../contracts/branches";
import type { CachedFileReport, PullReport } from "../contracts/reports";
import {
  recordReviewMetric,
  withReviewFile,
} from "../observability/review-metrics";
import { isChangedFilePath } from "../pulls/changed-file-path";
import { RepositoryError } from "../repository/errors";
import { reviewWithModels } from "../review/models/rubberduck";
import { overviewGrouping } from "../review/overview/groups";
import { synthesisePull } from "../review/overview/synthesis";
import {
  countFileRating,
  emptyFileBreakdown,
} from "../review/reports/file-breakdown";
import { displayOverviewSummary } from "../review/reports/overview-opening";
import { excludedFileCategory, overallRisk } from "../review/reports/risk";
import { assessBranchFiles, branchFileAssessment } from "./file-assessment";
import {
  type BranchJob,
  type BranchRequest,
  type BranchService,
  withBranchJob,
} from "./review-job";

export { getBranchComparison, listBranches } from "./comparison";
export {
  checkRepositoryConnection,
  repositoryBranchTarget,
} from "./connection";
export { generatePullDraft } from "./pull-draft";
export { getBranchHead, getBranchTarget } from "./refs";
export { openBranchComparison } from "./saved-review";

async function assessComparison(job: BranchJob) {
  const {
    comparison,
    credentials,
    engine,
    reviewers,
    slots,
    signal,
    length,
    guidance,
    progress,
  } = job;
  const { changes, batch, excluded } = await assessBranchFiles(job);
  const { files } = batch;
  if (changes.length) await progress({ kind: "synthesis" });
  let chatEvidence: object | undefined;
  const assessment = await synthesisePull(
    {
      title: "",
      description: "",
      revision: comparison.revision,
      files: comparison.files,
      commits: comparison.commits,
    },
    changes,
    async (evidence) => {
      recordReviewMetric("finalAssessments");
      if (job.chats) chatEvidence = evidence;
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
        {
          reportModel: (draft) => draft.model,
          onStart: () => progress({ kind: "synthesis", writing: true }),
        },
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
    overviewGrouping(
      job,
      (groups) => progress({ kind: "synthesis", groups }),
      job.prepareGroups,
    ),
  );
  const failed = changes.flatMap((change) =>
    "reviewFailed" in change ? [change.path] : [],
  );
  if (failed.length) assessment.failedFilePaths = failed;
  if (assessment.coverage) {
    const breakdown = emptyFileBreakdown();
    for (const { report } of files)
      countFileRating(breakdown, overallRisk(report.scores), report.findings);
    assessment.coverage = {
      ...assessment.coverage,
      breakdown,
      ...(job.overviewOnly && files.length && { reusedFiles: files.length }),
    };
  }
  assessment.reviewedAt = Date.now();
  assessment.summary = displayOverviewSummary(assessment.summary, "branch");
  const overview =
    job.chats?.overview(assessment, files, chatEvidence) ?? assessment;
  return {
    result: {
      revision: comparison.revision,
      overview,
      ...batch,
      files: files.map(({ path, report }) => ({ path, report })),
    },
    overview,
    ...batch,
  };
}

export function reviewBranch(
  service: BranchService,
  request: BranchRequest,
): Promise<BranchReview> {
  return withBranchJob(service, request, undefined, assessComparison);
}

export async function reviewBranchFile(
  service: BranchService,
  request: BranchRequest & { path: unknown },
): Promise<CachedFileReport> {
  const { path } = request;
  if (!isChangedFilePath(path))
    throw new RepositoryError("Invalid changed file path.");
  if (excludedFileCategory(path))
    throw new RepositoryError("This file type is excluded from review.");
  return withBranchJob(service, request, path, async (job) => {
    const selected = job.comparison.files.items.find(
      (file) => file.path === path,
    );
    if (!selected)
      throw new RepositoryError(
        "Select a changed file from this branch comparison.",
      );
    recordReviewMetric("fileCacheNotChecked");
    const result = await withReviewFile(1, () =>
      branchFileAssessment(job)(selected),
    ).catch((error: unknown) => {
      job.signal.throwIfAborted();
      recordReviewMetric("filesFailed");
      throw error;
    });
    return { result, files: [result] };
  });
}
