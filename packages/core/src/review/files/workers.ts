import type { ReviewCache } from "../../cache/review-cache";
import type { CachedFileReport } from "../../contracts/reports";
import type { ReviewProgress } from "../../contracts/review-options";
import { changedDiffLines, findingLines } from "../../diff/lines";
import { reviewContext } from "../../diff/patch";
import { snapshotChange } from "../../diff/snapshot-change";
import { recordHandledException } from "../../observability/host-diagnostics";
import {
  firstFileReady,
  recordFileCacheMiss,
  recordReviewedFile,
  recordReviewMetric,
  withReviewFile,
} from "../../observability/review-metrics";
import type { readCommitSnapshot } from "../../pulls/snapshots/commit";
import { fullPatchReader } from "../../pulls/snapshots/full-patches";
import type { ProviderFile } from "../../pulls/snapshots/patches";
import type { readPullSnapshot } from "../../pulls/snapshots/pull";
import { RepositoryError } from "../../repository/errors";
import { outdatedReviewHead } from "../../repository/object-id";
import type { ReviewJob } from "../job";
import type { ChangeEvidence } from "../overview/evidence";
import { ReviewModelsUnavailableError } from "../reports/errors";
import { ReviewError } from "../reports/parse";
import type { createFileAssessment } from "./assessment";
import { fileChunks } from "./chunks";
import { githubDescriptionFile } from "./description-file";

export async function assessListedFiles(
  {
    signal,
    stop,
    execution,
    slots,
    sha,
    resume,
    chats,
    grant,
    number,
  }: ReviewJob,
  read: Awaited<
    ReturnType<typeof readPullSnapshot | typeof readCommitSnapshot>
  >,
  entries: ProviderFile[],
  snapshot: ReturnType<ReviewCache["beginPull"]> | undefined,
  tip: ReturnType<ReviewCache["reviewedTip"]>,
  { assessFile, fileConversation }: ReturnType<typeof createFileAssessment>,
  progress: (event: ReviewProgress) => Promise<void>,
  verifiedDescriptionHead?: string,
) {
  const { details, ctx, resolveEntry } = read;
  const fullPatch =
    ctx.github || ctx.gitlab ? fullPatchReader(ctx, entries) : undefined;
  const relatedFiles =
    chats && !sha && !resume
      ? entries.slice(0, 20).map(({ file }) => ({
          path: file.path.slice(0, 256),
          status: file.status.slice(0, 32),
        }))
      : undefined;
  const changes: ChangeEvidence[] = [];
  const postChangeFiles = new Map<string, string>();
  const fileResults: (CachedFileReport | undefined)[] = [];
  let reusedFiles = 0;
  let next = 0;
  let reviewFailure: ReviewError | undefined;
  const savedOnly = !!resume || execution.overviewOnly;
  async function processEntry(index: number) {
    const entry = resolveEntry
      ? await resolveEntry(entries[index])
      : entries[index];
    if (verifiedDescriptionHead) {
      const verified = githubDescriptionFile(
        entry,
        snapshot?.currentFile(entry.file.path),
        verifiedDescriptionHead,
      );
      if (verified) {
        signal.throwIfAborted();
        changes[index] = verified;
        recordReviewMetric("fileCacheHits");
        firstFileReady();
        recordReviewedFile(verified.review);
        return;
      }
    }
    const { completePatch, ...change } = await snapshotChange(
      { ctx, entry, revision: details.revision },
      signal,
      true,
      fullPatch,
    );
    signal.throwIfAborted();
    if (change.kind === "unavailable") {
      if (execution.overviewOnly && snapshot?.currentFile(change.path))
        throw new RepositoryError(
          "A saved file review could not be verified. Use the PR toolbar to review all files.",
        );
      recordReviewMetric("filesUnavailable");
      changes[index] = { ...entry.file, unavailable: change.reason };
      await progress({
        kind: "file-unavailable",
        path: change.path,
        reason: change.reason,
      });
      return;
    }
    let file = savedOnly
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
      savedOnly &&
      (!file ||
        file.report.previous ||
        outdatedReviewHead(file.report.reviewedHead, details.headCommit) ||
        file.fingerprint !== change.fingerprint ||
        file.report.context !== reviewContext(change))
    ) {
      if (snapshot) recordFileCacheMiss(!!file);
      else recordReviewMetric("fileCacheNotChecked");
      if (execution.overviewOnly)
        throw new RepositoryError(
          "The overview needs current file reviews. Use the PR toolbar to review all files.",
        );
      changes[index] = {
        ...entry.file,
        unavailable: "No matching saved file review.",
      };
      recordReviewMetric("filesUnavailable");
      return;
    }
    const reused = !!file;
    if (reused) recordReviewMetric("fileCacheHits");
    else if (!snapshot && !tip) recordReviewMetric("fileCacheNotChecked");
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
        if (
          !(error instanceof ReviewError) ||
          error instanceof ReviewModelsUnavailableError
        )
          throw error;
        recordHandledException("file-review", error);
        return error;
      });
      signal.throwIfAborted();
      if (report instanceof ReviewError) {
        recordReviewMetric("filesFailed");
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
      file = snapshot?.saveFile(file) ?? file;
    } else if (execution.overviewOnly) {
      reusedFiles++;
    } else if (!resume) {
      reusedFiles++;
      if (!sha && chats) {
        const report = fileConversation(
          file.report,
          change,
          ctx,
          details.headCommit,
          relatedFiles,
          { identity: file.fingerprint },
        );
        if (report.chatId !== file.report.chatId) {
          file = { ...file, report };
          file = snapshot?.saveFile(file) ?? file;
        }
      }
    }
    if (!sha && !savedOnly && chats)
      file = chats.withDiscussion(grant.url, number, file);
    if (!sha && !savedOnly && !execution.progress) fileResults[index] = file;
    firstFileReady();
    await progress({
      kind: "file-done",
      file,
      ...(reused && { reused: true }),
    });
    changes[index] = {
      ...entry.file,
      // The final model may see only an excerpt of a file reviewed in full.
      ...(!sha &&
        completePatch &&
        completePatch !== change.patch && {
          fullChangedLines: countPatchChanges(completePatch),
        }),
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
    recordReviewedFile(file.report);
    if (!resume && change.fileContext !== undefined)
      postChangeFiles.set(change.path, change.fileContext);
  }
  async function worker() {
    while (next < entries.length) {
      signal.throwIfAborted();
      const index = next++;
      try {
        await withReviewFile(index + 1, () => processEntry(index));
      } catch (error) {
        signal.throwIfAborted();
        if (!changes[index]) recordReviewMetric("filesFailed");
        const notifying = progress({
          kind: "file-error",
          path: entries[index].file.path,
          message:
            error instanceof RepositoryError || error instanceof ReviewError
              ? error.message
              : "Could not review this file.",
        });
        stop(error);
        await notifying;
        throw error;
      }
    }
  }
  await progress({ kind: "files-listed", total: entries.length });
  await slots.runFileWorkers(entries.length, signal, worker);
  return { changes, postChangeFiles, fileResults, reusedFiles, reviewFailure };
}

function countPatchChanges(patch: string) {
  let count = 0,
    inHunk = false;
  for (let start = 0; start < patch.length; ) {
    if (patch.startsWith("@@ ", start)) inHunk = true;
    else if (inHunk && (patch[start] === "+" || patch[start] === "-")) count++;
    const end = patch.indexOf("\n", start);
    if (end < 0) break;
    start = end + 1;
  }
  return count;
}
