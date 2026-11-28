import { createHash } from "node:crypto";
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import type { Credentials, FileReport } from "./contracts";
import {
  type FileSummary,
  fileLookup,
  reviewPatchChars,
  type selectedFile,
} from "./pull-details";
import {
  RepositoryAccessError,
  RepositoryError,
  type RepositoryGrant,
} from "./repositories";
import type { CacheScope } from "./sqlite-store";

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
export type ReviewPatch = FilePatch & { fileContext?: string };
export type FileChange = (
  | FilePatch
  | (FileSummary & { kind: "unavailable"; reason: string })
) & { revision?: string };

const maxLines = 800;
const maxItemBytes = 256 * 1024;
const maxContextBytes = 12_000;
type Selection = Awaited<ReturnType<typeof selectedFile>>;

function removed(status: string) {
  return status
    .split(",")
    .some((flag) => /^(?:delete|deleted|removed)$/i.test(flag.trim()));
}

export function reviewContext(change: ReviewPatch): FileReport["context"] {
  if (removed(change.status)) return "deleted";
  if (change.fileContext !== undefined) return "whole-file";
}

function withContext(change: FilePatch, text: string): ReviewPatch {
  return Buffer.byteLength(JSON.stringify(text)) <= maxContextBytes
    ? { ...change, fileContext: text }
    : change;
}

function itemUrl(
  root: URL,
  path: string,
  version: unknown,
  includeContent: boolean,
) {
  if (typeof version !== "string" || !/^[a-f0-9]{40}$/i.test(version))
    throw new RepositoryError(
      "Azure DevOps did not provide the commit needed for this diff.",
    );
  const url = new URL("items", root);
  url.search = new URLSearchParams({
    path,
    "versionDescriptor.versionType": "commit",
    "versionDescriptor.version": version,
    includeContent: String(includeContent),
    includeContentMetadata: "true",
    $format: "json",
    "api-version": "7.1",
  }).toString();
  return url;
}

function sides(file: FileSummary, before: unknown, after: unknown) {
  const flags = file.status
    .toLowerCase()
    .split(",")
    .map((flag) => flag.trim());
  return [
    !flags.includes("add") && {
      path: file.previousPath ?? file.path,
      version: before,
    },
    !flags.includes("delete") && { path: file.path, version: after },
  ] as const;
}

function boundedPatch(
  file: FileSummary,
  source: string,
  incomplete = false,
  contentId?: string,
  partialId?: string,
): FilePatch {
  const lines = source.slice(0, reviewPatchChars).split("\n", maxLines);
  const patch = lines.join("\n");
  const partial = incomplete || patch.length < source.length;
  // Matching prefixes alone cannot certify an unchanged large addition or deletion.
  const identity =
    contentId ??
    (partial
      ? (partialId ?? createHash("sha256").update(source).digest("hex"))
      : undefined);
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        file.path,
        file.previousPath,
        file.status,
        patch,
        partial,
        ...(identity ? [identity] : []),
      ]),
    )
    .digest("hex");
  return { ...file, kind: "patch", patch, partial, fingerprint };
}

async function boundedBody(
  response: Response,
  limit = maxItemBytes,
): Promise<Buffer | null> {
  // Don't materialise a large blob, even if Content-Length is missing or compressed.
  const reader = response.body?.getReader();
  if (!reader)
    throw new RepositoryError("The provider returned an empty file response.");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(parts);
}

async function itemText(response: Response): Promise<string | null> {
  const body = await boundedBody(response);
  if (!body) return null;
  let item: unknown;
  try {
    item = JSON.parse(body.toString("utf8"));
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

async function githubReviewContext(
  ctx: Selection["ctx"],
  sha: string,
  change: FilePatch,
  signal: AbortSignal,
) {
  let body: Buffer | null;
  try {
    const response = await ctx.request(
      new URL(`git/blobs/${sha}`, ctx.root),
      undefined,
      "application/vnd.github.raw+json",
    );
    body = await boundedBody(response, maxContextBytes);
  } catch (error) {
    signal.throwIfAborted();
    // Contents is optional for PR reviews. Don't hide revoked credentials.
    if (error instanceof RepositoryAccessError && error.status !== 403)
      throw error;
    if (
      error instanceof RepositoryError ||
      error instanceof TypeError ||
      (error instanceof DOMException && error.name === "TimeoutError")
    )
      return change;
    throw error;
  }
  signal.throwIfAborted();
  if (!body || body.includes(0)) return change;
  if (
    createHash("sha1")
      .update(`blob ${body.length}\0`)
      .update(body)
      .digest("hex") !== sha.toLowerCase()
  )
    throw new RepositoryError(
      "GitHub returned file content that does not match the reviewed blob.",
    );
  try {
    return withContext(
      change,
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body),
    );
  } catch (error) {
    if (error instanceof TypeError) return change;
    throw error;
  }
}

export async function readFileChange(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  path: unknown,
  signal: AbortSignal,
  cache?: CacheScope,
): Promise<FileChange> {
  const selected = await fileLookup(
    grant,
    credentials,
    number,
    path,
    signal,
    !!cache,
  );
  signal.throwIfAborted();
  const { ctx, stamp } = selected;
  const kind = "file-preview-v3";
  const key = JSON.stringify([number, path]);
  const hit =
    stamp &&
    cache?.get<{
      stamp: string;
      change: FilePatch & { revision?: string };
      before?: string;
      after?: string;
    }>(grant.url, kind, key);
  if (hit && hit.stamp === stamp) {
    // GitHub's PR detail and files APIs use the same PR-read permission. An
    // Azure patch also used item reads: recheck those exact paths and commits
    // without downloading their contents before returning the stored patch.
    if (ctx.github) return hit.change;
    const allowed = await Promise.all(
      sides(hit.change, hit.before, hit.after).map(async (side) => {
        if (!side) return true;
        const { data } = await ctx.get(
          itemUrl(ctx.root, side.path, side.version, false),
        );
        return (
          !!data &&
          typeof data === "object" &&
          "objectId" in data &&
          typeof data.objectId === "string" &&
          /^[a-f0-9]{40}$/iu.test(data.objectId)
        );
      }),
    );
    signal.throwIfAborted();
    if (allowed.every(Boolean)) return hit.change;
  }
  const entry = await selected.locate();
  signal.throwIfAborted();
  const change = await snapshotChange({ ...selected, entry }, signal, false);
  if (stamp && change.kind === "patch") {
    await selected.verify();
    signal.throwIfAborted();
    cache?.set(grant.url, kind, key, {
      stamp,
      change,
      before: typeof entry.before === "string" ? entry.before : undefined,
      after: typeof entry.after === "string" ? entry.after : undefined,
    });
  }
  return change;
}

export async function snapshotChange(
  { ctx, entry, revision }: Selection,
  signal: AbortSignal,
  forReview: boolean,
): Promise<FileChange & { fileContext?: string }> {
  const { row } = entry;
  const file = { ...entry.file, revision };
  const unavailable = (reason: string): FileChange => ({
    ...file,
    kind: "unavailable",
    reason,
  });
  const modified =
    !removed(file.status) && !/^(?:added|add)$/i.test(file.status);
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
    // The blob SHA comes from the same provider file entry as the patch.
    // Never use a mutable branch, renderer input, or a provider download URL.
    const sha = typeof row.sha === "string" ? row.sha : undefined;
    const change = boundedPatch(
      file,
      row.patch,
      incomplete,
      modified ? sha : undefined,
      sha ?? revision,
    );
    return forReview && modified && sha
      ? githubReviewContext(ctx, sha, change, signal)
      : change;
  }
  async function content(path: string, revision: unknown) {
    return itemText(await ctx.request(itemUrl(ctx.root, path, revision, true)));
  }
  const flags = file.status
    .toLowerCase()
    .split(",")
    .map((flag) => flag.trim());
  if (flags.includes("rename") && !file.previousPath)
    return unavailable(
      "Azure DevOps did not provide the previous path for this rename.",
    );
  const [before, after] = await Promise.all(
    sides(file, entry.before, entry.after).map((side) =>
      side ? content(side.path, side.version) : "",
    ),
  );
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
  const change = boundedPatch(
    file,
    patch,
    false,
    modified ? createHash("sha256").update(after).digest("hex") : undefined,
  );
  return forReview && modified ? withContext(change, after) : change;
}
