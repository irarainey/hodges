import { createHash } from "node:crypto";
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import type {
  AnalysisEngine,
  CachedFileReport,
  Credentials,
  ReviewLength,
} from "./contracts";
import {
  type FileSummary,
  readPullSnapshot,
  selectedFile,
} from "./pull-details";
import { type ChangeEvidence, synthesisePull } from "./pull-synthesis";
import {
  queueStamp,
  RepositoryError,
  type RepositoryGrant,
} from "./repositories";
import type { ReviewCache } from "./review-cache";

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

const maxChars = 24_000;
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

export async function summariseSelection(
  engine: Pick<AnalysisEngine, "summarisePull" | "summariseFile">,
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
  selection?: unknown,
  cache?: ReviewCache,
  model?: string,
  length?: ReviewLength,
) {
  if (selection === undefined) {
    const { details, ctx, entries } = await readPullSnapshot(
      grant,
      credentials,
      number,
      signal,
      maxChars,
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
    const fileReviews: CachedFileReport[] = [];
    for (const entry of entries) {
      signal.throwIfAborted();
      const change = await snapshotChange(
        { ctx, entry, revision: details.revision },
        signal,
      );
      if (change.kind === "unavailable") {
        changes.push({ ...entry.file, unavailable: change.reason });
        continue;
      }
      let file = snapshot?.files.get(change.path);
      if (!file || file.fingerprint !== change.fingerprint) {
        const report = await engine.summariseFile(
          credentials,
          change,
          signal,
          model,
          length,
        );
        signal.throwIfAborted();
        file = { path: change.path, fingerprint: change.fingerprint, report };
        snapshot?.saveFile(file);
      }
      fileReviews.push(file);
      changes.push({
        ...entry.file,
        patch: change.patch,
        partial: change.partial,
        review: file.report,
      });
    }
    const report = await synthesisePull(
      details,
      changes,
      (evidence) =>
        engine.summarisePull(credentials, evidence, signal, model, length),
      signal,
    );
    signal.throwIfAborted();
    if (
      details.queueStamp &&
      queueStamp((await ctx.read("")).data, ctx.github) !== details.queueStamp
    )
      throw new RepositoryError(
        "The PR changed while it was being reviewed. Refresh and review the new revision.",
      );
    signal.throwIfAborted();
    snapshot?.savePull(report);
    return { ...report, revision: details.revision, fileReviews };
  }
  if (
    !selection ||
    typeof selection !== "object" ||
    !("path" in selection) ||
    !("fingerprint" in selection) ||
    typeof selection.fingerprint !== "string" ||
    !/^[0-9a-f]{64}$/.test(selection.fingerprint)
  )
    throw new RepositoryError("Invalid file summary request.");
  const change = await readFileChange(
    grant,
    credentials,
    number,
    selection.path,
    signal,
  );
  if (change.kind !== "patch" || change.fingerprint !== selection.fingerprint)
    throw new RepositoryError(
      "The file diff has changed. Reopen it before requesting an overview.",
    );
  signal.throwIfAborted();
  const save = cache?.fileWriter(
    grant.url,
    number,
    change.revision,
    model,
    length,
  );
  const report = await engine.summariseFile(
    credentials,
    change,
    signal,
    model,
    length,
  );
  signal.throwIfAborted();
  save?.({ path: change.path, fingerprint: change.fingerprint, report });
  return report;
}
