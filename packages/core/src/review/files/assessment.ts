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
import type { FileSummary, PullContext } from "../../pulls/context";
import type { ProviderFile } from "../../pulls/snapshots/patches";
import { isGitObjectId } from "../../repository/object-id";
import type { ReviewJob } from "../job";
import { isReviewInterruption } from "../models/retries";
import { reviewWithModels } from "../models/rubberduck";
import { ReviewError, reviewMetadata } from "../reports/parse";
import { chunkStage } from "./chunk-stage";
import { combinedScores, fileChunks } from "./chunks";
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

export function createFileAssessment({
  engine,
  sha,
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
}: ReviewJob) {
  const checkedCommitSources = new Map<string, FindingCheck["related"]>();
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
    report = fileReviewAtHead(report, head);
    return !sha && chats
      ? chats.capture(
          grant.url,
          number,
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
    ctx: PullContext,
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
      { onStart, reportModel: (draft) => draft.model, retryFileFormat: true },
    );
    const context = reviewContext(change);
    let checkedSources: FindingCheck["related"] | undefined;
    let final = report;
    if (report.findings.length) {
      signal.throwIfAborted();
      checkedSources = isGitObjectId(head)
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
        { retryFileFormat: true },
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
    ctx: PullContext,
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
    let completed = 0;
    let progress = Promise.resolve();
    const findingSources = new Map<FileReport, FindingCheck["related"]>();
    const notify = () => {
      const chunk = { completed, total: parts.length };
      progress = progress.then(() => {
        signal.throwIfAborted();
        return execution.progress?.({
          kind: "file-start",
          revision,
          path: change.path,
          chunk,
        });
      });
      return progress;
    };
    try {
      await notify();
      const reports = await chunkStage(
        parts.length,
        slots,
        signal,
        async (index) => {
          let report = checkpoint?.reports.get(index);
          if (!report) {
            const result = await assessPart(
              { ...change, ...parts[index] },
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
          completed++;
          await notify();
          return report;
        },
      );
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
        const next = await chunkStage(
          Math.ceil(summaries.length / 4),
          slots,
          signal,
          async (index) => {
            const group = summaries.slice(index * 4, (index + 1) * 4);
            if (group.length === 1) {
              return { summary: group[0], model: undefined };
            }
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
            return value;
          },
        );
        for (const value of next) if (value.model) ids.add(value.model);
        summaries = next.map((value) => value.summary);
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
        primary && reports.find((report) => report.findings.includes(primary));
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
        completed === parts.length
          ? `All ${parts.length} change blocks were assessed but consolidation failed. Retry the file review.`
          : `Incomplete review: ${completed} of ${parts.length} change blocks assessed. Retry the file review.`,
        { cause: error },
      );
    }
  }
  return { assessFile, fileConversation, checkedCommitSources };
}
