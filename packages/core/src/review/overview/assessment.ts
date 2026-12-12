import type { AnalysisEngine } from "../../contracts/analysis-engine";
import type { CachedFileReport, PullReport } from "../../contracts/reports";
import { usedFileContents } from "../../contracts/reports";
import type { ReviewProgress } from "../../contracts/review-options";
import { reviewPatchChars } from "../../diff/preview";
import { trackWork } from "../../observability/activity-log";
import {
  recordReviewFileList,
  recordReviewMetric,
} from "../../observability/review-metrics";
import { queueStamp } from "../../pulls/list/item";
import {
  currentReviewWording,
  descriptionKey,
  verifyDescriptionSource,
} from "../../pulls/revision";
import { readCommitSnapshot } from "../../pulls/snapshots/commit";
import { readPullSnapshot } from "../../pulls/snapshots/pull";
import { RepositoryError } from "../../repository/errors";
import { chatMetadata, type createFileAssessment } from "../files/assessment";
import { assessListedFiles } from "../files/workers";
import { type ReviewJob, warmReviewRuntime } from "../job";
import { reviewWithModels } from "../models/rubberduck";
import { canReadReviewedCommit } from "../open-pull";
import { countFileRating, emptyFileBreakdown } from "../reports/file-breakdown";
import { ReviewError, reviewMetadata } from "../reports/parse";
import { excludedFileCategory, overallRisk } from "../reports/risk";
import { descriptionEvidence } from "./description";
import { assessWording } from "./description-check";
import { maxPullEvidenceBytes, type PullEvidence } from "./evidence";
import type { OverviewNote } from "./groups";
import { overviewContext } from "./source-context";
import { synthesisePull } from "./synthesis";

export async function assessPull(
  job: ReviewJob,
  files: ReturnType<typeof createFileAssessment>,
  fresh: boolean,
) {
  const {
    engine,
    sha,
    resume,
    models,
    slots,
    signal,
    grant,
    credentials,
    number,
    cache,
    chats,
    model,
    length,
    guidance,
    execution,
  } = job;
  const { checkedSourcesByFile } = files;
  const checkRead = !sha ? cache?.guardRead(grant.url, number) : undefined;
  const prepared = !sha
    ? execution.prepared?.take(grant.url, number, execution.snapshot)
    : undefined;
  const [read] = await Promise.all([
    trackWork(execution.activity, "readReviewSnapshot", signal, async () =>
      sha
        ? readCommitSnapshot(
            grant,
            credentials,
            number,
            sha,
            signal,
            cache?.sourceStore,
          )
        : readPullSnapshot(
            grant,
            credentials,
            number,
            signal,
            reviewPatchChars,
            prepared,
            undefined,
            cache?.sourceStore,
          ),
    ),
    models.length <= 1 &&
    !resume &&
    !execution.overviewOnly &&
    prepared?.entries.some(({ file }) => !excludedFileCategory(file.path))
      ? warmReviewRuntime(job)
      : undefined,
  ]);
  signal.throwIfAborted();
  const { ctx, entries: listed } = read;
  let { details } = read;
  if (execution.overviewOnly && !details.revision)
    throw new RepositoryError(
      "Cannot verify saved file reviews for this PR. Use the PR toolbar to review all files.",
    );
  recordReviewMetric("commitsListed", sha ? 1 : details.commits.items.length);
  recordReviewMetric("commitListTruncated", Number(details.commits.truncated));
  const entries = listed.filter(({ file }) => !excludedFileCategory(file.path));
  recordReviewFileList(
    listed.length,
    listed.length - entries.length,
    details.files.truncated,
  );
  // Commit patches are parent-relative and must never seed PR or file ratings.
  const begin = (fresh: boolean) =>
    cache?.beginPull(
      grant.url,
      number,
      details,
      model,
      length,
      fresh,
      guidance,
    );
  checkRead?.(details);
  let snapshot = sha ? undefined : begin(fresh);
  const saved = snapshot?.currentPull;
  let verifiedDescriptionHead: string | undefined;
  if (resume) {
    if (
      !saved?.coverage?.reviewed ||
      saved.previous ||
      descriptionKey(details) !== resume
    )
      throw new RepositoryError(
        "The saved overview no longer matches this PR or the review settings. Refresh and review the PR again.",
      );
    if (ctx.gitlab || (ctx.github && saved.coverage.contextualFiles)) {
      if (!(await canReadReviewedCommit(ctx, ctx.root, details.headCommit)))
        throw new RepositoryError(
          ctx.gitlab
            ? "Cannot resume the description check. Check read access to this GitLab project."
            : "Cannot resume the description check. Check Contents: Read-only access on GitHub.",
        );
      if (ctx.github) verifiedDescriptionHead = details.headCommit;
    }
    if (!engine.checkDescription)
      throw new ReviewError("The title and description check is unavailable.");
  }
  const reviewed =
    "isHead" in read &&
    read.isHead &&
    cache?.reviewedTip(
      grant.url,
      number,
      queueStamp(ctx.pr, ctx.github, read.prRevision),
      model,
      length,
      guidance,
      read.prRevision,
    );
  const tip =
    reviewed && "prRevision" in read && read.prRevision === reviewed.revision
      ? reviewed
      : undefined;
  const progress = async (event: ReviewProgress) => {
    signal.throwIfAborted();
    if (
      (resume && event.kind !== "checking-description") ||
      (execution.overviewOnly && event.kind !== "synthesis")
    )
      return;
    await execution.progress?.({ ...event, revision: details.revision });
  };
  const { changes, postChangeFiles, fileResults, reusedFiles, reviewFailure } =
    await assessListedFiles(
      job,
      read,
      entries,
      snapshot,
      tip,
      files,
      progress,
      verifiedDescriptionHead,
    );
  if (
    execution.overviewOnly &&
    (ctx.gitlab ||
      (ctx.github &&
        (saved?.coverage?.contextualFiles ||
          changes.some(
            (change) => "review" in change && usedFileContents(change.review),
          )))) &&
    !(await canReadReviewedCommit(ctx, ctx.root, details.headCommit))
  )
    throw new RepositoryError(
      ctx.gitlab
        ? "Cannot reuse these file reviews. Check read access to this GitLab project."
        : "Cannot reuse these file reviews. Check Contents: Read-only access on GitHub.",
    );
  const excludedFiles = listed.length - entries.length;
  const reviewedFiles = changes.filter((change) => "review" in change).length;
  async function checkWording(
    key: string,
    check: NonNullable<AnalysisEngine["checkDescription"]>,
  ) {
    const evidence = descriptionEvidence(details, changes, excludedFiles);
    await progress({ kind: "checking-description", key });
    const checked = await assessWording(job, check, evidence);
    await verifyDescriptionSource(ctx, details, signal);
    return { key, ...checked };
  }
  if (resume && saved && engine.checkDescription) {
    if (reviewedFiles !== saved.coverage?.reviewed)
      throw new RepositoryError(
        "The saved file reviews no longer match the available changes. Review the PR again to check its description.",
      );
    await verifyDescriptionSource(ctx, details, signal);
    let checked = saved;
    if (execution.fresh || saved.descriptionCheck?.key !== resume) {
      checked = {
        ...saved,
        descriptionCheck: await checkWording(
          resume,
          engine.checkDescription.bind(engine),
        ),
      };
      snapshot?.savePull(checked);
    }
    return {
      ...checked,
      revision: details.revision,
      headCommit: details.headCommit,
    };
  }
  if (
    reviewFailure &&
    !changes.some(
      (change) =>
        "review" in change && overallRisk(change.review.scores) !== "unrated",
    )
  )
    throw reviewFailure;
  if (ctx.gitlab && changes.some((change) => "unavailable" in change))
    throw new RepositoryError(
      "GitLab could not supply a reviewable diff for every eligible file. You can still read the available file reviews. No overall rating was assigned.",
    );
  if (!execution.overviewOnly && snapshot?.wordingChanged()) {
    const checkWordingRead = cache?.guardRead(grant.url, number);
    const wording = await currentReviewWording(ctx, details, signal);
    snapshot.assertCurrent();
    details = { ...details, ...wording };
    checkWordingRead?.(details);
    snapshot = begin(false);
  }
  const key = !sha && descriptionKey(details);
  let descriptionCheck: PullReport["descriptionCheck"];
  if (key && reviewedFiles) {
    if (execution.overviewOnly) {
      if (saved?.descriptionCheck?.key === key)
        descriptionCheck = saved.descriptionCheck;
    } else if (engine.checkDescription) {
      descriptionCheck = await checkWording(
        key,
        engine.checkDescription.bind(engine),
      );
    }
  }
  if (entries.length || !listed.length)
    await progress({
      kind: "synthesis",
      ...(descriptionCheck && { descriptionCheck }),
    });
  let chatEvidence: PullEvidence | undefined;
  const combineGroup = engine.combineOverviewGroup?.bind(engine);
  const assessment = await synthesisePull(
    details,
    changes,
    async (evidence) => {
      recordReviewMetric("finalAssessments");
      if (chats) {
        chatEvidence = {
          ...evidence,
          coverage: { ...evidence.coverage },
        };
        if (sha && !evidence.postChangeFiles)
          overviewContext(changes, postChangeFiles)?.attach(
            chatEvidence,
            maxPullEvidenceBytes + 6000,
          );
      }
      const { value: report, ...panel } = await reviewWithModels<PullReport>(
        job.reviewers,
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
      return { ...report, ...panel };
    },
    signal,
    sha ? "commit" : "whole PR",
    excludedFiles,
    tip?.report,
    postChangeFiles,
    checkedSourcesByFile,
    descriptionCheck?.verdict === "Good description"
      ? descriptionCheck.note
      : undefined,
    combineGroup && {
      slots,
      async combine(inputs) {
        const { value } = await reviewWithModels<OverviewNote[]>(
          (await job.reviewers()).models.slice(0, 1),
          slots,
          signal,
          (id, ..._drafts) =>
            combineGroup(credentials, inputs, signal, id, guidance),
          { retryFileFormat: true },
        );
        return value;
      },
    },
    snapshot?.expectedChangeCount,
  );
  signal.throwIfAborted();
  if (assessment.coverage && reusedFiles)
    assessment.coverage = { ...assessment.coverage, reusedFiles };
  if (
    !sha &&
    (execution.overviewOnly || details.queueStamp || details.revision)
  )
    await verifyDescriptionSource(ctx, details, signal);
  signal.throwIfAborted();
  if ("verifyHead" in read) await read.verifyHead();
  signal.throwIfAborted();
  assessment.reviewedAt = Date.now();
  if (descriptionCheck) assessment.descriptionCheck = descriptionCheck;
  if (!sha && assessment.coverage) {
    const breakdown = emptyFileBreakdown();
    const failed: string[] = [];
    for (const change of changes)
      if ("review" in change)
        countFileRating(
          breakdown,
          overallRisk(change.review.scores),
          change.review.findings,
        );
      else if ("reviewFailed" in change) failed.push(change.path);
    if (failed.length) assessment.failedFilePaths = failed;
    assessment.coverage = { ...assessment.coverage, breakdown };
  }
  const report = chats
    ? chats.capture(grant.url, number, assessment, {
        label: sha ? `Commit ${sha.slice(0, 8)}` : "PR review",
        head: sha ?? details.headCommit,
        needsContents: !!sha || !!assessment.coverage?.contextualFiles,
        evidence: {
          pr: sha ? chatMetadata(ctx) : reviewMetadata(details),
          reviewedChange: chatEvidence ?? {
            scope: sha ? "commit" : "whole PR",
            coverage: assessment.coverage,
          },
        },
      })
    : assessment;
  if (sha && "prRevision" in read)
    cache?.saveCommit(
      grant.url,
      number,
      sha,
      report,
      read.isHead
        ? {
            revision: read.prRevision,
            stamp: queueStamp(ctx.pr, ctx.github, read.prRevision),
            model,
            length,
            guidance,
          }
        : undefined,
    );
  snapshot?.savePull(report);
  if (report.changeCount !== undefined)
    recordReviewMetric("overviewChangeCount", report.changeCount);
  // Streaming callers already received every file report.
  return {
    ...report,
    revision: details.revision,
    ...(!sha && details.headCommit && { headCommit: details.headCommit }),
    ...(!sha &&
      !execution.overviewOnly &&
      !execution.progress && {
        fileReviews: fileResults.filter(
          (file): file is CachedFileReport => !!file,
        ),
      }),
  };
}
