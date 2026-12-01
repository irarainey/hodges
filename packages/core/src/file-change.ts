import { createHash } from "node:crypto";
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import type { Credentials, FileReport } from "./contracts";
import {
  boundedPatch,
  displayPatchChars,
  githubPreview,
  modified,
  previewKind,
  removed,
  type StoredPreview,
  savePreview,
} from "./file-preview";
import {
  type FileSummary,
  fileLookup,
  type selectedFile,
} from "./pull-details";
import {
  RepositoryAccessError,
  RepositoryError,
  type RepositoryGrant,
} from "./repositories";
import type { CacheScope } from "./sqlite-store";
import { type StreamedText, streamedPatch } from "./streamed-patch";

export interface FileSelection {
  path: string;
  fingerprint: string;
}
export type FilePatch = FileSummary & {
  kind: "patch";
  patch: string;
  partial: boolean;
  extra?: string;
  displayComplete?: boolean;
  fingerprint: string;
  commits?: { before?: string; after?: string };
};
export interface FindingCheck {
  draft: FileReport;
  related: { path: string; text: string; partial: boolean }[];
}
export type ReviewPatch = FilePatch & {
  segment?: { offset: number; length: number };
  contentsDiff?: true;
  fileContext?: string;
  findingCheck?: FindingCheck;
};
export type FileChange = (
  | FilePatch
  | (FileSummary & { kind: "unavailable"; reason: string })
) & { revision?: string };

const maxItemBytes = 256 * 1024;
const maxCompareBytes = 4 * 1024 * 1024;
const maxContextBytes = 12_000;
type Selection = Awaited<ReturnType<typeof selectedFile>>;

export function reviewContext(change: ReviewPatch): FileReport["context"] {
  if (removed(change.status)) return "deleted";
  if (change.fileContext !== undefined) return "whole-file";
}

function withContext(change: FilePatch, text: string): ReviewPatch {
  return text.length <= maxContextBytes &&
    Buffer.byteLength(JSON.stringify(text)) <= maxContextBytes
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

async function itemText(response: Response, limit = maxItemBytes) {
  const body = await boundedBody(response, limit);
  if (!body)
    return {
      tooLarge: true,
      reason:
        limit === maxCompareBytes
          ? "The file response exceeds the 4 MiB comparison limit."
          : "The file response exceeds the related-file read limit.",
    } as const;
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
    return { reason: "Binary file; no text diff is available." } as const;
  if (!("content" in item) || typeof item.content !== "string")
    throw new RepositoryError("Azure DevOps did not return file content.");
  return item.content.includes("\0")
    ? ({ reason: "Binary file; no text diff is available." } as const)
    : item.content;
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

// Only the host constructs these read-only URLs. Never follow a source link or
// use a mutable branch name to corroborate a finding.
export async function relatedFileText(
  ctx: Selection["ctx"],
  path: string,
  head: string,
  signal: AbortSignal,
) {
  if (
    !/^[a-f0-9]{40}$/iu.test(head) ||
    /[\\\p{Cc}]/u.test(path) ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    return;
  try {
    if (!ctx.github) {
      const item = await itemText(
        await ctx.request(itemUrl(ctx.root, `/${path}`, head, true)),
      );
      return typeof item === "string" ? item : undefined;
    }
    const url = new URL(
      `contents/${path.split("/").map(encodeURIComponent).join("/")}`,
      ctx.root,
    );
    url.searchParams.set("ref", head);
    const body = await boundedBody(
      await ctx.request(url, undefined, "application/vnd.github.raw+json"),
    );
    if (!body || body.includes(0)) return;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(error instanceof RepositoryError) ||
      ![403, 404].includes(error.status ?? 0)
    )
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
  const key = JSON.stringify([number, path]);
  const hit = stamp && cache?.get<StoredPreview>(grant.url, previewKind, key);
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
    if (allowed.every(Boolean))
      return {
        ...hit.change,
        commits: { before: hit.before, after: hit.after },
      };
  }
  const entry = await selected.locate(displayPatchChars);
  signal.throwIfAborted();
  const change = await snapshotChange({ ...selected, entry }, signal, false);
  if (change.kind !== "patch") return change;
  const commits = {
    before: typeof entry.before === "string" ? entry.before : undefined,
    after: typeof entry.after === "string" ? entry.after : undefined,
  };
  if (cache && stamp) {
    await selected.verify();
    signal.throwIfAborted();
    // A reconstructed GitHub patch requires Contents access on every read.
    if (!ctx.github || (entry.row.patch && !entry.row.providerPartial))
      savePreview(cache, grant.url, number, {
        stamp,
        change,
        ...commits,
      });
  }
  return ctx.github ? change : { ...change, commits };
}

function commitSha(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    "sha" in value &&
    typeof value.sha === "string" &&
    /^[a-f0-9]{40}$/i.test(value.sha)
  )
    return value.sha;
}

export async function snapshotChange(
  { ctx, entry, revision }: Pick<Selection, "ctx" | "entry" | "revision">,
  signal: AbortSignal,
  forReview: boolean,
): Promise<
  FileChange & {
    fileContext?: string;
    contentsDiff?: true;
    completePatch?: string;
  }
> {
  const { row } = entry;
  const file = { ...entry.file, revision };
  const unavailable = (reason: string): FileChange => ({
    ...file,
    kind: "unavailable",
    reason,
  });
  const isModified = modified(file.status);
  let before: string | StreamedText, after: string | StreamedText;
  if (ctx.github) {
    // The blob SHA comes from the same provider file entry as the patch.
    // Never use a mutable branch, renderer input, or a provider download URL.
    const sha = typeof row.sha === "string" ? row.sha : undefined;
    const change = githubPreview(entry, revision, !forReview);
    if (change.kind === "patch" && !row.providerPartial) {
      if (!forReview) return change;
      const evidence =
        isModified && sha
          ? await githubReviewContext(ctx, sha, change, signal)
          : change;
      if (!change.partial) return evidence;
      let patch = row.patch;
      if (row.clipped) {
        const page = String(entry.githubPage ?? 1);
        const response = entry.after
          ? await ctx.get(
              new URL(
                `commits/${entry.after}?per_page=100&page=${page}`,
                ctx.root,
              ),
            )
          : await ctx.read("/files", { per_page: "100", page });
        const data = response.data;
        const rows = Array.isArray(data)
          ? data
          : data && typeof data === "object" && "files" in data
            ? data.files
            : undefined;
        patch = Array.isArray(rows)
          ? rows.find((r) => r?.filename === file.path)?.patch
          : undefined;
        if (
          typeof patch !== "string" ||
          createHash("sha256").update(patch).digest("hex") !== row.patchId
        )
          throw new RepositoryError(
            "The diff changed during review. Refresh the PR and try again.",
          );
      }
      if (typeof patch !== "string")
        return unavailable("The complete text diff is unavailable.");
      return { ...evidence, completePatch: patch };
    }
    const missing =
      change.kind === "unavailable"
        ? change
        : unavailable(
            "GitHub supplied an incomplete diff and the complete change could not be reconstructed.",
          );
    if (!sha || !/^[a-f0-9]{40}$/i.test(sha)) return missing;
    if (row.additions === 0 && row.deletions === 0 && file.status === "renamed")
      return unavailable("Renamed without any changed text lines.");
    try {
      const readText = async (url: URL, blob?: string) => {
        const body = await boundedBody(
          await ctx.request(url, undefined, "application/vnd.github.raw+json"),
          maxCompareBytes,
        );
        if (!body)
          return {
            open: () =>
              ctx.request(url, undefined, "application/vnd.github.raw+json"),
            blob,
          };
        if (
          blob &&
          createHash("sha1")
            .update(`blob ${body.length}\0`)
            .update(body)
            .digest("hex") !== blob.toLowerCase()
        )
          throw new RepositoryError(
            "GitHub returned content that does not match the listed blob.",
          );
        if (!body.includes(0)) {
          try {
            return new TextDecoder("utf-8", {
              fatal: true,
              ignoreBOM: true,
            }).decode(body);
          } catch (error) {
            if (!(error instanceof TypeError)) throw error;
          }
        }
        return {
          reason: "Binary or non-UTF-8 file; no text diff is available.",
        };
      };
      const current = await readText(
        new URL(`git/blobs/${sha}`, ctx.root),
        sha,
      );
      if (typeof current !== "string" && current.reason !== undefined)
        return unavailable(current.reason);
      after = removed(file.status) ? "" : current;
      before = removed(file.status) ? current : "";
      if (isModified) {
        let base = entry.before;
        if (!entry.after) {
          const head = commitSha(ctx.pr.head),
            target = commitSha(ctx.pr.base);
          if (!head || !target) return missing;
          const { data } = await ctx.get(
            new URL(`compare/${target}...${head}?per_page=1`, ctx.root),
          );
          base =
            data && typeof data === "object" && "merge_base_commit" in data
              ? commitSha(data.merge_base_commit)
              : undefined;
        }
        const path = file.previousPath ?? file.path;
        if (
          typeof base !== "string" ||
          !/^[a-f0-9]{40}$/i.test(base) ||
          /[\\\p{Cc}]/u.test(path) ||
          path.split("/").some((part) => !part || part === "." || part === "..")
        )
          return missing;
        const url = new URL(
          `contents/${path.split("/").map(encodeURIComponent).join("/")}`,
          ctx.root,
        );
        url.searchParams.set("ref", base);
        const original = await readText(url);
        if (typeof original !== "string" && original.reason !== undefined)
          return unavailable(original.reason);
        before = original;
      }
    } catch (error) {
      signal.throwIfAborted();
      if (
        error instanceof RepositoryError &&
        [403, 404].includes(error.status ?? 0)
      )
        return unavailable(
          "GitHub omitted the patch and the repository credential cannot read the file versions needed to compare it.",
        );
      throw error;
    }
  } else {
    const flags = file.status
      .toLowerCase()
      .split(",")
      .map((flag) => flag.trim());
    if (flags.includes("rename") && !file.previousPath)
      return unavailable(
        "Azure DevOps did not provide the previous path for this rename.",
      );
    const [original, updated] = await Promise.all(
      sides(file, entry.before, entry.after).map(async (side) => {
        if (!side) return "";
        const url = itemUrl(ctx.root, side.path, side.version, true);
        const item = await itemText(await ctx.request(url), maxCompareBytes);
        if (typeof item === "string" || !("tooLarge" in item)) return item;
        url.searchParams.set("$format", "octetStream");
        url.searchParams.delete("includeContentMetadata");
        url.searchParams.delete("includeContent");
        return {
          open: async () => {
            const response = await ctx.request(
              url,
              undefined,
              "application/octet-stream",
            );
            if (
              response.headers.get("content-type")?.includes("application/json")
            ) {
              await response.body?.cancel();
              throw new RepositoryError(
                "Azure DevOps did not return the raw file for the streaming comparison.",
              );
            }
            return response;
          },
        };
      }),
    );
    if (typeof original !== "string" && "reason" in original)
      return unavailable(original.reason);
    if (typeof updated !== "string" && "reason" in updated)
      return unavailable(updated.reason);
    before = original;
    after = updated;
  }
  signal.throwIfAborted();
  let patch: string | undefined, identity: string | undefined;
  if (typeof before === "string" && typeof after === "string") {
    if (before === after)
      return unavailable("There are no changed lines of text.");
    let lines = 0;
    for (const text of [before, after]) {
      for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) === 10 && ++lines > 160_000) break;
      }
    }
    if (lines <= 160_000)
      patch = createTwoFilesPatch(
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
  }
  if (!patch) {
    const streamed = await streamedPatch(before, after, signal);
    if (streamed.reason !== undefined) return unavailable(streamed.reason);
    patch = streamed.patch;
    identity = streamed.identity;
    if (!patch) return unavailable("There are no changed lines of text.");
  }
  const change = boundedPatch(
    file,
    patch,
    false,
    identity ??
      (typeof after === "string" && (isModified || ctx.github)
        ? createHash("sha256")
            .update(patch)
            .update("\0")
            .update(after)
            .digest("hex")
        : undefined),
    undefined,
    !forReview,
  );
  return forReview
    ? {
        ...(isModified && typeof after === "string"
          ? withContext(change, after)
          : change),
        ...(ctx.github && { contentsDiff: true }),
        ...(change.partial && { completePatch: patch }),
      }
    : change;
}
