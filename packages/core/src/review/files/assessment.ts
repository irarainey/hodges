import {
  type FileReport,
  fileReviewAtHead,
  usedFileContents,
} from "../../contracts/reports";
import { relatedFileText } from "../../diff/file-contents";
import {
  type FindingCheck,
  type ReviewPatch,
  reviewContext,
} from "../../diff/patch";
import { recordReviewMetric } from "../../observability/review-metrics";
import { withSourceReadPhase } from "../../observability/source-read-metrics";
import type { FileSummary, PullContext } from "../../pulls/context";
import type { ProviderFile } from "../../pulls/snapshots/patches";
import { isGitObjectId } from "../../repository/object-id";
import type { ReviewJob } from "../job";
import { reviewWithModels } from "../models/rubberduck";
import { ReviewError, reviewMetadata } from "../reports/parse";
import { blockFailure } from "./block-failure";
import { combineBlockSummaries } from "./block-summaries";
import { chunkStage } from "./chunk-stage";
import { combinedScores, fileReviewParts } from "./chunks";
import { findingContext } from "./finding-check";

export function chatMetadata(ctx: {
  github: boolean;
  pr: Record<string, unknown>;
}) {
  const description = ctx.pr[ctx.github ? "body" : "description"];
  return reviewMetadata({
    title: typeof ctx.pr.title === "string" ? ctx.pr.title : "",
    description: typeof description === "string" ? description : "",
  });
}

type PatchAssessmentJob = Pick<
  ReviewJob,
  | "engine"
  | "reviewers"
  | "slots"
  | "signal"
  | "credentials"
  | "length"
  | "guidance"
  | "blockCompleted"
>;

export function createFileAssessment(job: ReviewJob | PatchAssessmentJob) {
  const { engine, reviewers, slots, signal, credentials, length, guidance } =
    job;
  const pull = "number" in job ? job : undefined;
  const sha = pull?.sha;
  const checkedSourcesByFile = new Map<string, FindingCheck["related"]>();
  function fileConversation(
    report: FileReport,
    change: ReviewPatch,
    ctx: { github: boolean; pr: Record<string, unknown> } | undefined,
    head?: string,
    relatedFiles?: FileSummary[],
    reuse?: { identity: string },
    checkedSources?: FindingCheck["related"],
  ) {
    signal.throwIfAborted();
    report = fileReviewAtHead(report, head);
    return !sha && ctx && pull?.chats
      ? pull.chats.capture(
          pull.grant.url,
          pull.number,
          report,
          {
            label: `File: ${change.path}`,
            filePath: change.path,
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
    ctx: PullContext | undefined,
    head: string | undefined,
    listEntries: () =>
      | readonly ProviderFile[]
      | Promise<readonly ProviderFile[]>,
    onStart?: () => Promise<void>,
  ) {
    recordReviewMetric("fileAssessments");
    const { value: report, ...panel } = await reviewWithModels<FileReport>(
      reviewers,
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
      { onStart, reportModel: (draft) => draft.model, retryFileFormat: true },
    );
    const context = reviewContext(change);
    let checkedSources: FindingCheck["related"] | undefined;
    let final = report;
    if (report.findings.length) {
      signal.throwIfAborted();
      checkedSources =
        ctx && isGitObjectId(head)
          ? await withSourceReadPhase("fileEvidence", async () =>
              findingContext(change, await listEntries(), (path) =>
                relatedFileText(ctx, path, head, signal),
              ),
            )
          : [];
      const check = { draft: report, related: checkedSources };
      const checkModel = report.model ?? (await reviewers()).models[0];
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
        { retryFileFormat: true },
      );
      final = checked.value;
      signal.throwIfAborted();
      if (sha && final.findings.length && checkedSources.length)
        checkedSourcesByFile.set(change.path, checkedSources);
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
    ctx: PullContext | undefined,
    head: string | undefined,
    entries: () => readonly ProviderFile[] | Promise<readonly ProviderFile[]>,
    relatedFiles?: FileSummary[],
    onStart?: () => Promise<void>,
    verify?: () => Promise<void>,
  ) {
    const parts = fileReviewParts(change, completePatch);
    if (parts.length === 1) {
      const { assessed, checkedSources } = await assessPart(
        { ...change, ...parts[0], partial: false },
        ctx,
        head,
        entries,
        onStart,
      );
      await verify?.();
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
    const checkpoint =
      revision && pull?.cache
        ? pull.cache.checkpoints.file(
            pull.grant.url,
            pull.number,
            revision,
            change.path,
            change.fingerprint,
            reviewContext(change),
            !!change.contentsDiff,
            pull.model,
            length,
            guidance,
          )
        : undefined;
    const reports: FileReport[] = [];
    const pending = parts.flatMap((_, index) => {
      const saved = checkpoint?.reports.get(index);
      if (!saved) return [index];
      reports[index] = saved;
      return [];
    });
    let completed = parts.length - pending.length;
    let progress = Promise.resolve();
    const findingSources = new Map<FileReport, FindingCheck["related"]>();
    const notify = () => {
      const chunk = { completed, total: parts.length };
      progress = progress.then(() => {
        signal.throwIfAborted();
        return pull?.execution.progress?.({
          kind: "file-start",
          revision,
          path: change.path,
          chunk,
        });
      });
      return progress;
    };
    let failedBlock: number | undefined;
    await notify();
    const selection = await reviewers();
    try {
      await chunkStage(
        pending.length,
        slots,
        signal,
        async (i) => {
          const index = pending[i];
          const result = await assessPart(
            { ...change, ...parts[index], partial: true },
            ctx,
            head,
            entries,
          ).catch((error: unknown) => {
            failedBlock ??= index + 1;
            throw error;
          });
          const report = result.assessed;
          reports[index] = report;
          if (result.checkedSources)
            findingSources.set(report, result.checkedSources);
          signal.throwIfAborted();
          // Revalidate related sources on retry rather than reusing evidence
          // obtained with a permission the grant may no longer have.
          if (!result.checkedSources?.length)
            checkpoint?.reports.set(index, report);
          completed++;
          job.blockCompleted?.();
          await notify();
        },
        selection.models.length || 1,
      );
    } catch (error) {
      if (!failedBlock) throw error;
      throw blockFailure(
        error,
        `Block ${failedBlock} failed (${completed} of ${parts.length} assessed).`,
        checkpoint?.reports.size ?? 0,
        signal,
      );
    }
    const ids = new Set(
      reports.flatMap((r) => r.usedModels ?? (r.model ? [r.model] : [])),
    );
    const first = reports[0].model;
    const lead =
      first && !selection.unavailable.includes(first)
        ? first
        : selection.models[0];
    const combine = engine.combineFileSummaries?.bind(engine);
    if (!combine)
      throw new ReviewError("This engine cannot consolidate block reviews.");
    const combined = await combineBlockSummaries(
      reports.map((r) => r.summary),
      slots,
      signal,
      lead,
      checkpoint?.summaries,
      async (group) => {
        const { value } = await reviewWithModels<{
          summary: string;
          model?: string;
        }>(
          lead ? [lead] : [],
          slots,
          signal,
          (id, ..._drafts) =>
            combine(
              credentials,
              change.path,
              group,
              signal,
              id,
              length,
              guidance,
            ),
          { retryFileFormat: true },
        );
        job.blockCompleted?.();
        return value;
      },
    ).catch((error: unknown) => {
      throw blockFailure(
        error,
        `All ${parts.length} blocks were assessed, but the file explanation could not be combined.`,
        checkpoint?.reports.size ?? 0,
        signal,
      );
    });
    for (const id of combined.models) ids.add(id);
    signal.throwIfAborted();
    const partialPanel = reports
      .map((r) => r.panelCoverage)
      .filter((panel) => panel !== undefined)
      .sort((a, b) => a.used - b.used)[0];
    const assessed: FileReport = {
      ...combinedScores(reports),
      summary: combined.summary,
      reviewedChunks: parts.length,
      reviewedAt: Date.now(),
      model: lead,
      ...(partialPanel && { panelCoverage: partialPanel }),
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
      primary && reports.find((report) => report.findings.includes(primary));
    const sources = owner && findingSources.get(owner);
    if (sha) {
      checkedSourcesByFile.delete(change.path);
      if (sources?.length) checkedSourcesByFile.set(change.path, sources);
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
  }
  return { assessFile, fileConversation, checkedSourcesByFile };
}
