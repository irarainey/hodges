import type {
  AnalysisEngine,
  CachedFileReport,
  Credentials,
  DescriptionVerdict,
  FileReport,
  PullAssessments,
  PullReport,
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
} from "./contracts";
import { usedFileContents } from "./contracts";
import { changedDiffLines, findingLines } from "./diff-lines";
import {
  type FindingCheck,
  type ReviewPatch,
  relatedFileText,
  reviewContext,
  snapshotChange,
} from "./file-change";
import { combinedScores, fileChunks } from "./file-chunks";
import { findingContext } from "./finding-check";
import { isReviewInterruption, reviewFailureKind } from "./model-retries";
import { overviewContext } from "./overview-context";
import {
  descriptionKey,
  type FileSummary,
  type PreparedPulls,
  type pullContext,
  readCommitSnapshot,
  readPullSnapshot,
  reviewPatchChars,
  selectedFile,
  verifyDescriptionSource,
} from "./pull-details";
import { ReviewError, ReviewTimeoutError, reviewMetadata } from "./pull-report";
import {
  type ChangeEvidence,
  maxPullEvidenceBytes,
  type PullEvidence,
  pullEvidence,
  synthesisePull,
} from "./pull-synthesis";
import {
  azureDescriptionVersion,
  parseRepository,
  queueStamp,
  queueVersion,
  RepositoryError,
  type RepositoryGrant,
  repositoryReader,
  StaleFileDiffError,
  validateReviewModelProfile,
} from "./repositories";
import type { ReviewCache } from "./review-cache";
import type { ReviewChats } from "./review-chat";
import {
  firstFileReady,
  measureReview,
  recordReviewMetric,
} from "./review-metrics";
import { SessionReviewSlots } from "./review-scheduler";
import { excludedFileCategory, overallRisk } from "./risk";
import { reviewWithModels } from "./rubberduck";
import type { ProviderFile } from "./snapshot-patches";

interface ReviewExecution extends ReviewOptions {
  slots?: SessionReviewSlots;
  prepared?: PreparedPulls;
  progress?: (event: ReviewProgress) => void | Promise<void>;
  metrics?: (counts: Readonly<Record<string, number>>) => void;
}

interface ReviewRequest {
  grant: RepositoryGrant;
  credentials: Credentials;
  number: number;
  signal: AbortSignal;
  selection?: unknown;
  commit?: unknown;
  cache?: ReviewCache;
  chats?: ReviewChats;
  model?: string;
  length?: ReviewLength;
  guidance?: string;
  execution?: ReviewExecution;
}

async function canReadReviewedCommit(
  get: ReturnType<typeof repositoryReader>["get"],
  endpoint: string,
  witness?: string,
) {
  if (!witness) return false;
  try {
    const { data } = await get(new URL(`${endpoint}/git/commits/${witness}`));
    if (
      !data ||
      typeof data !== "object" ||
      !("sha" in data) ||
      data.sha !== witness
    )
      throw new RepositoryError(
        "GitHub did not confirm access to the reviewed commit.",
      );
    return true;
  } catch (error) {
    if (
      error instanceof RepositoryError &&
      (error.status === 403 || error.status === 404)
    )
      return false;
    throw error;
  }
}

export async function openReviewedPull(
  prepared: PreparedPulls,
  reviews: ReviewCache,
  {
    grant,
    credentials,
    number,
    signal,
    model,
    length,
    guidance,
    chats,
  }: ReviewRequest,
) {
  const { details, snapshot, feedback } = await prepared.open(
    grant,
    credentials,
    number,
    signal,
  );
  signal.throwIfAborted();
  const restored = reviews.restoreDisplayed(
    grant.url,
    number,
    details,
    model,
    length,
    guidance,
  );
  const cached = restored.cached;
  restored.descriptionKey = descriptionKey(details);
  const repo = parseRepository(grant.url);
  restored.version = await queueVersion(details.queueStamp);
  if (repo.provider === "azure")
    restored.descriptionVersion = await azureDescriptionVersion(
      details.description,
    );
  if (!cached) return { ...restored, ...feedback, snapshot };
  const ids = new Set(
    [...(cached.commits ?? []), ...(cached.commitHistory ?? [])].map(
      ({ id }) => id,
    ),
  );
  const contextual =
    cached.pull?.coverage?.contextualFiles ||
    cached.files.some((file) => usedFileContents(file.report));
  const witness =
    ids.values().next().value ?? (contextual ? details.headCommit : undefined);
  if (repo.provider === "github" && (witness || contextual)) {
    // A live PR read establishes Pull requests permission, not Contents permission,
    // which was needed for commit diffs and whole-file context.
    const { get } = repositoryReader(grant, credentials, signal);
    if (!(await canReadReviewedCommit(get, repo.endpoint, witness))) {
      if (cached.pull?.coverage?.contextualFiles) delete cached.pull;
      cached.files = cached.files.filter(
        (file) => !usedFileContents(file.report),
      );
      delete cached.commitHistory;
      if (ids.size)
        cached.commits = [...ids].map((id) => ({
          id,
          error:
            "Cannot restore this commit review. Check Contents: Read-only access on GitHub.",
        }));
      if (
        !cached.outdatedHead &&
        !cached.pull &&
        !cached.files.length &&
        !cached.commits?.length
      )
        delete restored.cached;
    }
    signal.throwIfAborted();
  }
  chats?.restore(grant.url, number, restored);
  return { ...restored, ...feedback, snapshot };
}

export function summariseSelection(
  service: PullAssessments & Pick<AnalysisEngine, "withPullReview">,
  {
    grant,
    credentials,
    number,
    signal,
    selection,
    commit,
    cache,
    chats,
    model,
    length,
    guidance,
    execution = {},
  }: ReviewRequest,
) {
  if (
    commit !== undefined &&
    (typeof commit !== "string" ||
      !/^[a-f0-9]{40}$/i.test(commit) ||
      selection !== undefined)
  )
    throw new RepositoryError("Select a single commit from the pull request.");
  const sha = commit;
  const resume = execution.resumeDescription;
  if (
    resume !== undefined &&
    (!/^[a-f0-9]{64}$/.test(resume) ||
      sha ||
      selection !== undefined ||
      execution.fresh)
  )
    throw new RepositoryError("Invalid title and description check request.");
  const models = validateReviewModelProfile(model)?.split(",") ?? [];
  async function run(engine: PullAssessments, signal: AbortSignal) {
    const slots = execution.slots ?? new SessionReviewSlots();
    if (execution.concurrency !== undefined)
      slots.setLimit(execution.concurrency);
    const checkedCommitSources = new Map<string, FindingCheck["related"]>();
    function chatMetadata(ctx: {
      github: boolean;
      pr: Record<string, unknown>;
    }) {
      const description = ctx.pr[ctx.github ? "body" : "description"];
      return reviewMetadata({
        title: typeof ctx.pr.title === "string" ? ctx.pr.title : "",
        description: typeof description === "string" ? description : "",
      });
    }
    function fileConversation(
      report: FileReport,
      change: ReviewPatch,
      ctx: { github: boolean; pr: Record<string, unknown> },
      head?: string,
      relatedFiles?: FileSummary[],
      reuse?: { identity: string },
      checkedSources?: FindingCheck["related"],
    ) {
      signal.throwIfAborted();
      return !sha && chats
        ? chats.capture(
            grant.url,
            number,
            report,
            {
              label: `File: ${change.path}`,
              head,
              needsContents: usedFileContents(report),
              evidence: {
                pr: chatMetadata(ctx),
                change,
                relatedFiles,
                checkedSources,
              },
            },
            reuse,
          )
        : report;
    }
    async function assessPart(
      change: ReviewPatch,
      ctx: Awaited<ReturnType<typeof pullContext>>,
      head: string | undefined,
      listEntries: () =>
        | readonly ProviderFile[]
        | Promise<readonly ProviderFile[]>,
      onStart?: () => Promise<void>,
    ) {
      recordReviewMetric("fileAssessments");
      const { value: report, ...panel } = await reviewWithModels<FileReport>(
        models,
        slots,
        signal,
        (id, ...drafts) =>
          engine.summariseFile(
            credentials,
            change,
            signal,
            id,
            length,
            guidance,
            ...drafts,
          ),
        onStart,
        (draft) => draft.model,
      );
      const context = reviewContext(change);
      let checkedSources: FindingCheck["related"] | undefined;
      let final = report;
      if (report.findings.length) {
        signal.throwIfAborted();
        checkedSources =
          head && /^[a-f0-9]{40}$/iu.test(head)
            ? await findingContext(change, await listEntries(), (path) =>
                relatedFileText(ctx, path, head, signal),
              )
            : [];
        const check = { draft: report, related: checkedSources };
        const checkModel = report.model ?? models[0];
        const checked = await reviewWithModels<FileReport>(
          checkModel ? [checkModel] : [],
          slots,
          signal,
          (id, ...drafts) =>
            engine.summariseFile(
              credentials,
              { ...change, findingCheck: check },
              signal,
              id,
              length,
              guidance,
              ...drafts,
            ),
        );
        final = checked.value;
        signal.throwIfAborted();
        if (sha && final.findings.length && checkedSources.length)
          checkedCommitSources.set(change.path, checkedSources);
      }
      const assessed = {
        ...final,
        ...panel,
        reviewedAt: Date.now(),
        ...(checkedSources && {
          findingCheck: checkedSources.length
            ? ("related" as const)
            : ("local" as const),
        }),
        ...(context && { context }),
        ...(change.contentsDiff && { contentsDiff: true as const }),
        ...(change.partial && { partialDiff: true as const }),
      };
      return { assessed, checkedSources };
    }

    async function assessFile(
      change: ReviewPatch,
      completePatch: string | undefined,
      revision: string | undefined,
      ctx: Awaited<ReturnType<typeof pullContext>>,
      head: string | undefined,
      entries: () => readonly ProviderFile[] | Promise<readonly ProviderFile[]>,
      relatedFiles?: FileSummary[],
      onStart?: () => Promise<void>,
      verify?: () => Promise<void>,
    ) {
      if (!change.partial) {
        const { assessed, checkedSources } = await assessPart(
          change,
          ctx,
          head,
          entries,
          onStart,
        );
        return fileConversation(
          assessed,
          change,
          ctx,
          head,
          relatedFiles,
          undefined,
          checkedSources,
        );
      }
      if (!completePatch)
        throw new ReviewError(
          "The complete diff is unavailable. No file rating was assigned.",
        );
      const parts = fileChunks(completePatch);
      const checkpoint =
        revision && cache
          ? cache.chunkRun(
              grant.url,
              number,
              revision,
              change.path,
              change.fingerprint,
              reviewContext(change),
              !!change.contentsDiff,
              model,
              length,
              guidance,
            )
          : undefined;
      const reports: FileReport[] = [];
      const findingSources = new Map<FileReport, FindingCheck["related"]>();
      const notify = () =>
        execution.progress?.({
          kind: "file-start",
          revision,
          path: change.path,
          chunk: { completed: reports.length, total: parts.length },
        });
      try {
        for (const [index, part] of parts.entries()) {
          signal.throwIfAborted();
          await notify();
          let report = checkpoint?.reports.get(index);
          if (!report) {
            const result = await assessPart(
              { ...change, ...part },
              ctx,
              head,
              entries,
            );
            report = result.assessed;
            if (result.checkedSources)
              findingSources.set(report, result.checkedSources);
            signal.throwIfAborted();
            // Revalidate related sources on retry rather than reusing evidence
            // obtained with a permission the grant may no longer have.
            if (!result.checkedSources?.length)
              checkpoint?.reports.set(index, report);
          }
          reports.push(report);
        }
        await notify();
        const combine = engine.combineFileSummaries?.bind(engine);
        const ids = new Set(
          reports.flatMap((r) => r.usedModels ?? (r.model ? [r.model] : [])),
        );
        let summaries = reports.map((r) => r.summary);
        const lead = reports[0].model ?? models[0];
        while (summaries.length > 1) {
          if (!combine)
            throw new ReviewError(
              "This engine cannot consolidate chunk reviews.",
            );
          const next: string[] = [];
          for (let i = 0; i < summaries.length; i += 4) {
            const group = summaries.slice(i, i + 4);
            if (group.length === 1) {
              next.push(group[0]);
              continue;
            }
            const { value } = await reviewWithModels<{
              summary: string;
              model?: string;
            }>(lead ? [lead] : [], slots, signal, (id, ..._drafts) =>
              combine(
                credentials,
                change.path,
                group,
                signal,
                id,
                length,
                guidance,
              ),
            );
            if (value.model) ids.add(value.model);
            next.push(value.summary);
          }
          summaries = next;
        }
        signal.throwIfAborted();
        const assessed: FileReport = {
          ...combinedScores(reports),
          summary: summaries[0],
          reviewedChunks: parts.length,
          reviewedAt: Date.now(),
          model: lead,
          ...(ids.size && { usedModels: [...ids] }),
          context: reviewContext(change),
          ...(change.contentsDiff && { contentsDiff: true }),
          ...(reports.some((r) => r.findingCheck === "related")
            ? { findingCheck: "related" }
            : reports.some((r) => r.findingCheck)
              ? { findingCheck: "local" }
              : {}),
        };
        await verify?.();
        const primary = assessed.findings[0];
        const owner =
          primary &&
          reports.find((report) => report.findings.includes(primary));
        const sources = owner && findingSources.get(owner);
        if (sha) {
          checkedCommitSources.delete(change.path);
          if (sources?.length) checkedCommitSources.set(change.path, sources);
        }
        const captured = fileConversation(
          assessed,
          change,
          ctx,
          head,
          relatedFiles,
          undefined,
          sources,
        );
        checkpoint?.finish();
        return captured;
      } catch (error) {
        signal.throwIfAborted();
        if (isReviewInterruption(error)) throw error;
        throw new ReviewError(
          reports.length === parts.length
            ? `All ${parts.length} change blocks were assessed but consolidation failed. Retry the file review.`
            : `Incomplete review: ${reports.length} of ${parts.length} change blocks assessed. Retry the file review.`,
        );
      }
    }
    if (selection === undefined) {
      const prepared = !sha
        ? execution.prepared?.take(grant.url, number, execution.snapshot)
        : undefined;
      // An explicit review can start its private CLI while the host rechecks a
      // recent ticket. Never queue a warmup or open a model session for it.
      const [read] = await Promise.all([
        sha
          ? readCommitSnapshot(grant, credentials, number, sha, signal)
          : readPullSnapshot(
              grant,
              credentials,
              number,
              signal,
              reviewPatchChars,
              prepared,
            ),
        models.length <= 1 &&
        !resume &&
        engine.prepareRuntime &&
        prepared?.entries.some(({ file }) => !excludedFileCategory(file.path))
          ? slots
              .runIfAvailable(signal, engine.prepareRuntime)
              ?.catch((error: unknown) => {
                // Warmup is optional. A real assessment can start a fresh runtime.
                signal.throwIfAborted();
                if (
                  isReviewInterruption(error) ||
                  reviewFailureKind(error) === "permanent"
                )
                  throw error;
              })
          : undefined,
      ]);
      signal.throwIfAborted();
      const { details, ctx, entries: listed, resolveEntry } = read;
      const entries = listed.filter(
        ({ file }) => !excludedFileCategory(file.path),
      );
      const relatedFiles =
        chats && !sha
          ? entries.slice(0, 20).map(({ file }) => ({
              path: file.path.slice(0, 256),
              status: file.status.slice(0, 32),
            }))
          : undefined;
      // Commit patches are parent-relative and must never seed PR or file ratings.
      const snapshot = sha
        ? undefined
        : cache?.beginPull(
            grant.url,
            number,
            details,
            model,
            length,
            fresh,
            guidance,
          );
      const saved = resume ? snapshot?.currentPull : undefined;
      if (resume) {
        if (
          !saved?.coverage?.reviewed ||
          saved.previous ||
          descriptionKey(details) !== resume
        )
          throw new RepositoryError(
            "The saved overview no longer matches this PR or the review settings. Refresh and review the PR again.",
          );
        if (
          ctx.github &&
          saved.coverage.contextualFiles &&
          !(await canReadReviewedCommit(
            ctx.get,
            parseRepository(grant.url).endpoint,
            details.headCommit,
          ))
        )
          throw new RepositoryError(
            "Cannot resume the description check. Check Contents: Read-only access on GitHub.",
          );
        if (!engine.checkDescription)
          throw new ReviewError(
            "The title and description check is unavailable.",
          );
      }
      const reviewed =
        sha &&
        cache?.reviewedTip(
          grant.url,
          number,
          queueStamp(ctx.pr, ctx.github),
          model,
          length,
          guidance,
        );
      const tip =
        reviewed &&
        "prRevision" in read &&
        read.prRevision === reviewed.revision
          ? reviewed
          : undefined;
      const changes: ChangeEvidence[] = [];
      const postChangeFiles = new Map<string, string>();
      const fileResults: (CachedFileReport | undefined)[] = [];
      let reusedFiles = 0;
      let next = 0;
      let stopped = false;
      let reviewFailure: ReviewError | undefined;
      const progress = async (event: ReviewProgress) => {
        signal.throwIfAborted();
        if (resume && event.kind !== "checking-description") return;
        await execution.progress?.({ ...event, revision: details.revision });
      };
      async function processEntry(index: number) {
        const entry = resolveEntry
          ? await resolveEntry(entries[index])
          : entries[index];
        const { completePatch, ...change } = await snapshotChange(
          { ctx, entry, revision: details.revision },
          signal,
          true,
        );
        if (change.kind === "unavailable") {
          changes[index] = { ...entry.file, unavailable: change.reason };
          await progress({
            kind: "file-unavailable",
            path: change.path,
            reason: change.reason,
          });
          return;
        }
        let file = resume
          ? snapshot?.currentFile(change.path)
          : (snapshot?.reuseFile(
              change.path,
              change.fingerprint,
              reviewContext(change),
            ) ??
            tip?.matchingFile(
              change.path,
              change.fingerprint,
              reviewContext(change),
            ));
        if (
          resume &&
          (!file ||
            file.fingerprint !== change.fingerprint ||
            file.report.context !== reviewContext(change))
        ) {
          changes[index] = {
            ...entry.file,
            unavailable: "No matching saved file review.",
          };
          return;
        }
        const reused = !!file;
        if (!file) {
          const report = await assessFile(
            change,
            completePatch,
            details.revision,
            ctx,
            sha ?? details.headCommit,
            () => entries,
            relatedFiles,
            () => progress({ kind: "file-start", path: change.path }),
          ).catch((error: unknown) => {
            if (!(error instanceof ReviewError)) throw error;
            return error;
          });
          signal.throwIfAborted();
          if (report instanceof ReviewError) {
            reviewFailure ??= report;
            changes[index] = {
              ...entry.file,
              reviewFailed: true,
              partial: change.partial,
            };
            await progress({
              kind: "file-error",
              path: change.path,
              message: report.message,
            });
            return;
          }
          file = { path: change.path, fingerprint: change.fingerprint, report };
          snapshot?.saveFile(file);
        } else if (!resume) {
          recordReviewMetric("fileCacheHits");
          reusedFiles++;
          if (!sha && chats && !file.report.chatId) {
            file = {
              ...file,
              report: fileConversation(
                file.report,
                change,
                ctx,
                details.headCommit,
                relatedFiles,
                { identity: file.fingerprint },
              ),
            };
            snapshot?.saveFile(file);
          }
          if (!sha && chats)
            file = chats.withDiscussion(grant.url, number, file);
        }
        if (!sha && !execution.progress) fileResults[index] = file;
        firstFileReady();
        await progress({
          kind: "file-done",
          file,
          ...(reused && { reused: true }),
        });
        changes[index] = {
          ...entry.file,
          patch:
            completePatch && file.report.findings.length
              ? (fileChunks(completePatch).find(
                  (part) =>
                    findingLines(
                      changedDiffLines(part.patch),
                      file.report.findings[0],
                    ).length,
                )?.patch ?? change.patch)
              : change.patch,
          partial: change.partial,
          review: file.report,
        };
        if (change.fileContext !== undefined)
          postChangeFiles.set(change.path, change.fileContext);
      }
      async function worker() {
        while (!stopped && next < entries.length) {
          signal.throwIfAborted();
          const index = next++;
          try {
            await processEntry(index);
          } catch (error) {
            stopped = true;
            if (!signal.aborted)
              await progress({
                kind: "file-error",
                path: entries[index].file.path,
                message:
                  error instanceof RepositoryError ||
                  error instanceof ReviewError
                    ? error.message
                    : "Could not review this file.",
              });
            throw error;
          }
        }
      }
      await progress({ kind: "files-listed", total: entries.length });
      await slots.runFileWorkers(entries.length, signal, worker);
      async function finishDescription(
        report: PullReport,
        evidence: PullEvidence,
        key: string,
        check: NonNullable<AnalysisEngine["checkDescription"]>,
      ) {
        await progress({
          kind: "checking-description",
          key,
          report,
          headCommit: details.headCommit,
        });
        const { value: verdict, ...checkStatus } =
          await reviewWithModels<DescriptionVerdict>(
            models,
            slots,
            signal,
            (id, ...drafts) =>
              check(
                credentials,
                evidence,
                report.summary,
                signal,
                id,
                guidance,
                ...drafts,
              ),
          ).catch((error: unknown) => {
            signal.throwIfAborted();
            if (isReviewInterruption(error)) throw error;
            return {
              value: null,
              ...(reviewFailureKind(error) === "timeout" && {
                timedOut: true as const,
              }),
            };
          });
        signal.throwIfAborted();
        await verifyDescriptionSource(ctx, details, signal);
        const checked = {
          ...report,
          descriptionCheck: { key, verdict, ...checkStatus },
        };
        snapshot?.savePull(checked);
        return checked;
      }
      if (resume && saved && engine.checkDescription) {
        const evidence = pullEvidence(
          details,
          changes,
          "whole PR",
          listed.length - entries.length,
          null,
          0,
        );
        if (evidence.coverage.reviewed !== saved.coverage?.reviewed)
          throw new RepositoryError(
            "The saved file reviews no longer match the available changes. Review the PR again to check its description.",
          );
        await verifyDescriptionSource(ctx, details, signal);
        const checked =
          saved.descriptionCheck?.key === resume
            ? saved
            : await finishDescription(
                saved,
                evidence,
                resume,
                engine.checkDescription.bind(engine),
              );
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
            "review" in change &&
            overallRisk(change.review.scores) !== "unrated",
        )
      )
        throw reviewFailure;
      if (entries.length || !listed.length)
        await progress({ kind: "synthesis" });
      let chatEvidence: PullEvidence | undefined;
      let descriptionEvidence: PullEvidence | undefined;
      const assessment = await synthesisePull(
        details,
        changes,
        async (evidence) => {
          recordReviewMetric("finalAssessments");
          if (!sha && engine.checkDescription && evidence.coverage.reviewed)
            descriptionEvidence = evidence;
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
          const { value: report, ...panel } =
            await reviewWithModels<PullReport>(
              models,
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
              undefined,
              (draft) => draft.model,
            );
          return { ...report, ...panel };
        },
        signal,
        sha ? "commit" : "whole PR",
        listed.length - entries.length,
        tip?.report,
        postChangeFiles,
        checkedCommitSources,
      );
      signal.throwIfAborted();
      if (assessment.coverage && reusedFiles)
        assessment.coverage = { ...assessment.coverage, reusedFiles };
      if (details.queueStamp || (descriptionEvidence && details.revision))
        await verifyDescriptionSource(ctx, details, signal);
      signal.throwIfAborted();
      if ("verifyHead" in read) await read.verifyHead();
      signal.throwIfAborted();
      assessment.reviewedAt = Date.now();
      let report = chats
        ? chats.capture(grant.url, number, assessment, {
            label: sha ? `Commit ${sha.slice(0, 8)}` : "PR review",
            head: sha ?? details.headCommit,
            needsContents: !!sha || !!assessment.coverage?.contextualFiles,
            evidence: {
              pr: chatMetadata(ctx),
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
          read.prRevision,
          queueStamp(ctx.pr, ctx.github),
          model,
          length,
          guidance,
        );
      snapshot?.savePull(report);
      const key = descriptionEvidence && descriptionKey(details);
      if (engine.checkDescription && descriptionEvidence && key) {
        report = await finishDescription(
          report,
          descriptionEvidence,
          key,
          engine.checkDescription.bind(engine),
        );
      }
      // Streaming callers already received every file report.
      return {
        ...report,
        revision: details.revision,
        ...(!sha && details.headCommit && { headCommit: details.headCommit }),
        ...(!sha &&
          !execution.progress && {
            fileReviews: fileResults.filter(
              (file): file is CachedFileReport => !!file,
            ),
          }),
      };
    }
    if (
      !selection ||
      typeof selection !== "object" ||
      !("path" in selection) ||
      !("fingerprint" in selection) ||
      typeof selection.fingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(selection.fingerprint)
    )
      throw new RepositoryError("Invalid file review request.");
    if (
      typeof selection.path === "string" &&
      excludedFileCategory(selection.path)
    )
      throw new RepositoryError("This file type is excluded from review.");
    const selected = await selectedFile(
      grant,
      credentials,
      number,
      selection.path,
      signal,
    );
    const { completePatch, ...change } = await snapshotChange(
      selected,
      signal,
      true,
    );
    if (change.kind !== "patch") throw new ReviewError(change.reason);
    if (change.fingerprint !== selection.fingerprint)
      throw new StaleFileDiffError();
    signal.throwIfAborted();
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
    const report = await assessFile(
      change,
      completePatch,
      selected.revision,
      selected.ctx,
      typeof head === "string" ? head : undefined,
      selected.relatedEntries,
      undefined,
      undefined,
      selected.verifyRevision,
    );
    signal.throwIfAborted();
    save?.({ path: change.path, fingerprint: change.fingerprint, report });
    firstFileReady();
    return report;
  }
  const fresh = execution.fresh === true && !sha && selection === undefined;
  const execute = (signal: AbortSignal) => {
    if (selection === undefined && !resume)
      cache?.clearCurrentCommit(grant.url, number, sha);
    return measureReview(
      () =>
        service.withPullReview
          ? service.withPullReview(
              credentials,
              signal,
              (engine) => run(engine, signal),
              models.length > 1,
            )
          : run(service, signal),
      execution.metrics,
    );
  };
  const result = cache
    ? cache.runReview(
        grant.url,
        number,
        resume
          ? "description"
          : sha
            ? "commit"
            : selection === undefined
              ? "pull"
              : "file",
        fresh,
        signal,
        execute,
      )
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
