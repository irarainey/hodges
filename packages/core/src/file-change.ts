import { createHash } from "node:crypto";
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import type {
  AnalysisEngine,
  CachedFileReport,
  Credentials,
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
} from "./contracts";
import {
  type FileSummary,
  type PreparedPulls,
  readPullSnapshot,
  reviewPatchChars,
  selectedFile,
} from "./pull-details";
import { ReviewFormatError } from "./pull-report";
import { type ChangeEvidence, synthesisePull } from "./pull-synthesis";
import {
  queueStamp,
  RepositoryError,
  type RepositoryGrant,
} from "./repositories";
import type { ReviewCache } from "./review-cache";
import {
  firstFileReady,
  measureReview,
  recordReviewMetric,
} from "./review-metrics";
import {
  hostModelSlots,
  type SessionReviewSlots,
  validatedConcurrency,
} from "./review-scheduler";

export interface FileSelection {
  path: string;
  fingerprint: string;
}
export type FilePatch = FileSummary & {
  kind: "patch";
  patch: string;
  partial: boolean;
  fingerprint: string;
};
export type FileChange = (
  | FilePatch
  | (FileSummary & { kind: "unavailable"; reason: string })
) & { revision?: string };

const maxChars = reviewPatchChars;
const maxLines = 800;
const maxItemBytes = 256 * 1024;

function boundedPatch(
  file: FileSummary,
  source: string,
  incomplete = false,
): FilePatch {
  const lines = source.slice(0, maxChars).split("\n", maxLines);
  const patch = lines.join("\n");
  const partial = incomplete || patch.length < source.length;
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        file.path,
        file.previousPath,
        file.status,
        patch,
        partial,
      ]),
    )
    .digest("hex");
  return { ...file, kind: "patch", patch, partial, fingerprint };
}

async function itemText(response: Response): Promise<string | null> {
  // Don't materialise a large blob, even if Content-Length is missing or compressed.
  const reader = response.body?.getReader();
  if (!reader)
    throw new RepositoryError("Azure DevOps returned an empty item response.");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxItemBytes) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  let item: unknown;
  try {
    item = JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    throw new RepositoryError("Azure DevOps did not return file metadata.");
  }
  if (!item || typeof item !== "object")
    throw new RepositoryError("Invalid Azure DevOps item.");
  if (
    "contentMetadata" in item &&
    item.contentMetadata &&
    typeof item.contentMetadata === "object" &&
    "isBinary" in item.contentMetadata &&
    item.contentMetadata.isBinary === true
  )
    return null;
  if (!("content" in item) || typeof item.content !== "string")
    throw new RepositoryError("Azure DevOps did not return file content.");
  return item.content.includes("\0") ? null : item.content;
}

export async function readFileChange(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  path: unknown,
  signal: AbortSignal,
): Promise<FileChange> {
  const selected = await selectedFile(grant, credentials, number, path, signal);
  return snapshotChange(selected, signal);
}

async function snapshotChange(
  { ctx, entry, revision }: Awaited<ReturnType<typeof selectedFile>>,
  signal: AbortSignal,
): Promise<FileChange> {
  const { row } = entry;
  const file = { ...entry.file, revision };
  const unavailable = (reason: string): FileChange => ({
    ...file,
    kind: "unavailable",
    reason,
  });
  if (ctx.github) {
    if (typeof row.patch !== "string" || !row.patch)
      return unavailable(
        "GitHub supplied no text diff. The file may be binary, too large, or renamed without text changes.",
      );
    const incomplete =
      (typeof row.additions === "number" &&
        (row.patch.match(/^\+/gm)?.length ?? 0) < row.additions) ||
      (typeof row.deletions === "number" &&
        (row.patch.match(/^-/gm)?.length ?? 0) < row.deletions);
    return boundedPatch(file, row.patch, incomplete);
  }
  async function content(path: string, revision: unknown) {
    if (typeof revision !== "string" || !/^[a-f0-9]{40}$/i.test(revision))
      throw new RepositoryError(
        "Azure DevOps did not provide the commit needed for this diff.",
      );
    const url = new URL("items", ctx.root);
    url.search = new URLSearchParams({
      path,
      "versionDescriptor.versionType": "commit",
      "versionDescriptor.version": revision,
      includeContent: "true",
      includeContentMetadata: "true",
      $format: "json",
      "api-version": "7.1",
    }).toString();
    return itemText(await ctx.request(url));
  }
  const flags = file.status
    .toLowerCase()
    .split(",")
    .map((flag) => flag.trim());
  if (flags.includes("rename") && !file.previousPath)
    return unavailable(
      "Azure DevOps did not provide the previous path for this rename.",
    );
  const [before, after] = await Promise.all([
    flags.includes("add")
      ? ""
      : content(file.previousPath ?? file.path, entry.before),
    flags.includes("delete") ? "" : content(file.path, entry.after),
  ]);
  signal.throwIfAborted();
  if (before === null || after === null)
    return unavailable(
      "No text preview: the file is binary or exceeds the preview size limit.",
    );
  if (before === after)
    return unavailable("There are no changed lines of text.");
  const patch = createTwoFilesPatch(
    file.previousPath ?? file.path,
    file.path,
    before,
    after,
    undefined,
    undefined,
    {
      context: 3,
      timeout: 150,
      headerOptions: OMIT_HEADERS,
    },
  );
  if (!patch)
    return unavailable("This change is too large to compare in the preview.");
  return boundedPatch(file, patch);
}

interface ReviewExecution extends ReviewOptions {
  slots?: SessionReviewSlots;
  prepared?: PreparedPulls;
  progress?: (event: ReviewProgress) => void | Promise<void>;
  metrics?: (counts: Readonly<Record<string, number>>) => void;
}

export function summariseSelection(
  engine: Pick<AnalysisEngine, "summarisePull" | "summariseFile">,
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
  selection?: unknown,
  cache?: ReviewCache,
  model?: string,
  length?: ReviewLength,
  execution: ReviewExecution = {},
) {
  return measureReview(async () => {
    const concurrency = validatedConcurrency(execution.concurrency);
    const slots = execution.slots ?? hostModelSlots;
    async function assessFile(change: FilePatch) {
      recordReviewMetric("fileAssessments");
      const report = await engine.summariseFile(
        credentials,
        change,
        signal,
        model,
        length,
      );
      return change.partial
        ? { ...report, partialDiff: true as const }
        : report;
    }
    if (execution.concurrency !== undefined)
      execution.slots?.setLimit(concurrency);
    if (selection === undefined) {
      const { details, ctx, entries } = await readPullSnapshot(
        grant,
        credentials,
        number,
        signal,
        maxChars,
        execution.prepared?.take(grant.url, number, execution.snapshot),
      );
      signal.throwIfAborted();
      const snapshot = cache?.beginPull(
        grant.url,
        number,
        details,
        model,
        length,
      );
      const changes: ChangeEvidence[] = [];
      const fileResults: (CachedFileReport | undefined)[] = [];
      let next = 0;
      let stopped = false;
      const progress = async (event: ReviewProgress) => {
        signal.throwIfAborted();
        await execution.progress?.({ ...event, revision: details.revision });
      };
      async function processEntry(index: number) {
        const entry = entries[index];
        const change = await snapshotChange(
          { ctx, entry, revision: details.revision },
          signal,
        );
        if (change.kind === "unavailable") {
          changes[index] = { ...entry.file, unavailable: change.reason };
          await progress({ kind: "file-unavailable", path: change.path });
          return;
        }
        let file = snapshot?.reuseFile(change.path, change.fingerprint);
        if (!file) {
          const report = await slots.run(signal, async () => {
            await progress({ kind: "file-start", path: change.path });
            signal.throwIfAborted();
            return assessFile(change);
          });
          signal.throwIfAborted();
          file = { path: change.path, fingerprint: change.fingerprint, report };
          snapshot?.saveFile(file);
        } else recordReviewMetric("fileCacheHits");
        fileResults[index] = file;
        firstFileReady();
        await progress({ kind: "file-done", file });
        changes[index] = {
          ...entry.file,
          patch: change.patch,
          partial: change.partial,
          review: file.report,
        };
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
      const workers = await Promise.allSettled(
        Array.from({ length: Math.min(concurrency, entries.length) }, worker),
      );
      for (const job of workers)
        if (job.status === "rejected") throw job.reason;
      await progress({ kind: "synthesis" });
      const report = await synthesisePull(
        details,
        changes,
        (evidence) =>
          slots.run(signal, () => {
            recordReviewMetric(
              evidence.scope === "group"
                ? "groupAssessments"
                : "finalAssessments",
            );
            return engine.summarisePull(
              credentials,
              evidence,
              signal,
              model,
              length,
            );
          }),
        signal,
        snapshot?.groups,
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
      snapshot?.savePull(report);
      // Streaming callers already received every file report.
      return {
        ...report,
        revision: details.revision,
        ...(!execution.progress && {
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
    const change = await readFileChange(
      grant,
      credentials,
      number,
      selection.path,
      signal,
    );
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
  }, execution.metrics);
}
