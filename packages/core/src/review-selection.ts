import type {
  AnalysisEngine,
  CachedFileReport,
  Credentials,
  PullAssessments,
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
} from "./contracts";
import { type ReviewPatch, reviewContext, snapshotChange } from "./file-change";
import {
  type PreparedPulls,
  readCommitSnapshot,
  readPullSnapshot,
  reviewPatchChars,
  selectedFile,
} from "./pull-details";
import { ReviewFormatError } from "./pull-report";
import { type ChangeEvidence, synthesisePull } from "./pull-synthesis";
import {
  parseRepository,
  queueStamp,
  RepositoryError,
  type RepositoryGrant,
  repositoryReader,
} from "./repositories";
import type { ReviewCache } from "./review-cache";
import {
  firstFileReady,
  measureReview,
  recordReviewMetric,
} from "./review-metrics";
import { SessionReviewSlots } from "./review-scheduler";
import { excludedFileCategory, overallRisk } from "./risk";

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
  model?: string;
  length?: ReviewLength;
  execution?: ReviewExecution;
}

export async function openReviewedPull(
  prepared: PreparedPulls,
  reviews: ReviewCache,
  { grant, credentials, number, signal, model, length }: ReviewRequest,
) {
  const { details, snapshot } = await prepared.open(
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
  );
  const cached = restored.cached;
  if (!cached) return { ...restored, snapshot };
  const repo = parseRepository(grant.url);
  if (repo.provider !== "github") return { ...restored, snapshot };
  const ids = new Set(
    [...(cached.commits ?? []), ...(cached.commitHistory ?? [])].map(
      ({ id }) => id,
    ),
  );
  const contextual =
    cached.pull?.coverage?.contextualFiles ||
    cached.files.some((file) => file.report.context === "whole-file");
  const witness =
    ids.values().next().value ?? (contextual ? details.headCommit : undefined);
  if (witness || contextual) {
    // A live PR read establishes Pull requests permission, not Contents permission,
    // which was needed for commit diffs and whole-file context.
    const { get } = repositoryReader(grant, credentials, signal);
    let allowed = false;
    if (witness) {
      try {
        const { data } = await get(
          new URL(`${repo.endpoint}/git/commits/${witness}`),
        );
        if (
          !data ||
          typeof data !== "object" ||
          !("sha" in data) ||
          data.sha !== witness
        )
          throw new RepositoryError(
            "GitHub did not confirm access to the reviewed commit.",
          );
        allowed = true;
      } catch (error) {
        if (
          !(error instanceof RepositoryError) ||
          (error.status !== 403 && error.status !== 404)
        )
          throw error;
      }
    }
    if (!allowed) {
      if (cached.pull?.coverage?.contextualFiles) delete cached.pull;
      cached.files = cached.files.filter(
        (file) => file.report.context !== "whole-file",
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
  return { ...restored, snapshot };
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
    model,
    length,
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
  async function run(engine: PullAssessments, signal: AbortSignal) {
    const slots = execution.slots ?? new SessionReviewSlots();
    if (execution.concurrency !== undefined)
      slots.setLimit(execution.concurrency);
    const concurrency = slots.capacity;
    async function assessFile(change: ReviewPatch) {
      recordReviewMetric("fileAssessments");
      const report = await engine.summariseFile(
        credentials,
        change,
        signal,
        model,
        length,
      );
      const context = reviewContext(change);
      return {
        ...report,
        ...(context && { context }),
        ...(change.partial && { partialDiff: true as const }),
      };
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
        engine.prepareRuntime &&
        prepared?.entries.some(({ file }) => !excludedFileCategory(file.path))
          ? slots.runIfAvailable(signal, engine.prepareRuntime)
          : undefined,
      ]);
      signal.throwIfAborted();
      const { details, ctx, entries: listed, resolveEntry } = read;
      const entries = listed.filter(
        ({ file }) => !excludedFileCategory(file.path),
      );
      // Commit patches are parent-relative and must never seed PR or file ratings.
      const snapshot = sha
        ? undefined
        : cache?.beginPull(grant.url, number, details, model, length);
      const reviewed =
        sha &&
        cache?.reviewedTip(
          grant.url,
          number,
          queueStamp(ctx.pr, ctx.github),
          model,
          length,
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
      let next = 0;
      let stopped = false;
      let formatFailure: ReviewFormatError | undefined;
      const progress = async (event: ReviewProgress) => {
        signal.throwIfAborted();
        await execution.progress?.({ ...event, revision: details.revision });
      };
      async function processEntry(index: number) {
        const entry = resolveEntry
          ? await resolveEntry(entries[index])
          : entries[index];
        const change = await snapshotChange(
          { ctx, entry, revision: details.revision },
          signal,
          true,
        );
        if (change.kind === "unavailable") {
          changes[index] = { ...entry.file, unavailable: change.reason };
          await progress({ kind: "file-unavailable", path: change.path });
          return;
        }
        let file =
          snapshot?.reuseFile(
            change.path,
            change.fingerprint,
            reviewContext(change),
          ) ??
          tip?.matchingFile(
            change.path,
            change.fingerprint,
            reviewContext(change),
          );
        if (!file) {
          const report = await slots.run(signal, async () => {
            await progress({ kind: "file-start", path: change.path });
            signal.throwIfAborted();
            try {
              return await assessFile(change);
            } catch (error) {
              if (!(error instanceof ReviewFormatError)) throw error;
              return error;
            }
          });
          signal.throwIfAborted();
          if (report instanceof ReviewFormatError) {
            formatFailure ??= report;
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
        } else recordReviewMetric("fileCacheHits");
        if (!sha && !execution.progress) fileResults[index] = file;
        firstFileReady();
        await progress({ kind: "file-done", file });
        changes[index] = {
          ...entry.file,
          patch: change.patch,
          partial: change.partial,
          review: file.report,
        };
        if (!sha && change.fileContext !== undefined)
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
                  error instanceof ReviewFormatError
                    ? error.message
                    : "Could not review this file.",
              });
            throw error;
          }
        }
      }
      await progress({ kind: "files-listed", total: entries.length });
      const workers = await Promise.allSettled(
        Array.from({ length: Math.min(concurrency, entries.length) }, worker),
      );
      signal.throwIfAborted();
      for (const job of workers)
        if (job.status === "rejected") throw job.reason;
      if (
        formatFailure &&
        !changes.some(
          (change) =>
            "review" in change &&
            overallRisk(change.review.scores) !== "unrated",
        )
      )
        throw formatFailure;
      if (entries.length || !listed.length)
        await progress({ kind: "synthesis" });
      const report = await synthesisePull(
        details,
        changes,
        (evidence) =>
          slots.run(signal, () => {
            recordReviewMetric("finalAssessments");
            return engine.summarisePull(
              credentials,
              evidence,
              signal,
              model,
              length,
            );
          }),
        signal,
        sha ? "commit" : "whole PR",
        listed.length - entries.length,
        tip?.report,
        postChangeFiles,
      );
      signal.throwIfAborted();
      if (details.queueStamp) {
        const { data } = await ctx.read("");
        const bodyKey = ctx.github ? "body" : "description";
        if (
          queueStamp(data, ctx.github) !== details.queueStamp ||
          !data ||
          typeof data !== "object" ||
          (Reflect.get(data, bodyKey) ?? "") !== details.description
        )
          throw new RepositoryError(
            "The PR changed while it was being reviewed. Refresh and review the new revision.",
          );
      }
      signal.throwIfAborted();
      if ("verifyHead" in read) await read.verifyHead();
      signal.throwIfAborted();
      const reviewedAt =
        sha && "prRevision" in read
          ? cache?.saveCommit(
              grant.url,
              number,
              sha,
              report,
              read.prRevision,
              queueStamp(ctx.pr, ctx.github),
              model,
              length,
            )
          : undefined;
      snapshot?.savePull(report);
      // Streaming callers already received every file report.
      return {
        ...report,
        revision: details.revision,
        ...(!sha && details.headCommit && { headCommit: details.headCommit }),
        ...(reviewedAt && { reviewedAt }),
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
    const change = await snapshotChange(selected, signal, true);
    if (change.kind !== "patch" || change.fingerprint !== selection.fingerprint)
      throw new RepositoryError(
        "The file diff has changed. Reopen the file, then select Review file.",
      );
    signal.throwIfAborted();
    const save = cache?.fileWriter(
      grant.url,
      number,
      change.revision,
      model,
      length,
    );
    const report = await slots.run(signal, () => assessFile(change));
    signal.throwIfAborted();
    save?.({ path: change.path, fingerprint: change.fingerprint, report });
    firstFileReady();
    return report;
  }
  const fresh = execution.fresh === true && !sha && selection === undefined;
  const execute = (signal: AbortSignal) => {
    if (!fresh && selection === undefined)
      cache?.clearCurrentCommit(grant.url, number, sha);
    return measureReview(
      () =>
        selection === undefined && service.withPullReview
          ? service.withPullReview(credentials, signal, (engine) =>
              run(engine, signal),
            )
          : run(service, signal),
      execution.metrics,
    );
  };
  return cache
    ? cache.runReview(
        grant.url,
        number,
        sha ? "commit" : selection === undefined ? "pull" : "file",
        fresh,
        signal,
        execute,
      )
    : execute(signal);
}
