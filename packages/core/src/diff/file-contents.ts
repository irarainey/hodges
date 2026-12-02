import { createHash } from "node:crypto";
import { recordHandledException } from "../observability/host-diagnostics";
import type { FileSummary } from "../pulls/context";
import { RepositoryAccessError, RepositoryError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import type { FilePatch, ReviewPatch, Selection } from "./patch";

const maxItemBytes = 256 * 1024;

export const maxCompareBytes = 4 * 1024 * 1024;

const maxContextBytes = 12_000;

export function withContext(change: FilePatch, text: string): ReviewPatch {
  return text.length <= maxContextBytes &&
    Buffer.byteLength(JSON.stringify(text)) <= maxContextBytes
    ? { ...change, fileContext: text }
    : change;
}

export function itemUrl(
  root: URL,
  path: string,
  version: unknown,
  includeContent: boolean,
) {
  if (!isGitObjectId(version))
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

export function sides(file: FileSummary, before: unknown, after: unknown) {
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

export async function boundedBody(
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

export async function itemText(response: Response, limit = maxItemBytes) {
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
  } catch (error) {
    throw new RepositoryError(
      "Azure DevOps did not return file metadata.",
      undefined,
      { cause: error },
    );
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

export async function githubReviewContext(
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
    ) {
      recordHandledException("file-context", error);
      return change;
    }
    throw error;
  }
  signal.throwIfAborted();
  if (!body || body.includes(0)) return change;
  if (!matchesBlob(body, sha))
    throw new RepositoryError(
      "GitHub returned file content that does not match the reviewed blob.",
    );
  try {
    return withContext(
      change,
      new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body),
    );
  } catch (error) {
    if (error instanceof TypeError) {
      recordHandledException("file-context", error);
      return change;
    }
    throw error;
  }
}

export function matchesBlob(body: Buffer, sha: string) {
  return (
    createHash("sha1")
      .update(`blob ${body.length}\0`)
      .update(body)
      .digest("hex") === sha.toLowerCase()
  );
}

// Only construct URLs from relative paths and immutable object IDs.
export function isPinnedFile(
  path: string,
  version: unknown,
): version is string {
  return (
    isGitObjectId(version) &&
    !/[\\\p{Cc}]/u.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== "..")
  );
}

export function githubContentsUrl(root: URL, path: string, version: string) {
  const url = new URL(
    `contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    root,
  );
  url.searchParams.set("ref", version);
  return url;
}

export async function relatedFileText(
  ctx: Selection["ctx"],
  path: string,
  head: string,
  signal: AbortSignal,
) {
  if (!isPinnedFile(path, head)) return;
  try {
    if (!ctx.github) {
      const item = await itemText(
        await ctx.request(itemUrl(ctx.root, `/${path}`, head, true)),
      );
      return typeof item === "string" ? item : undefined;
    }
    const url = githubContentsUrl(ctx.root, path, head);
    const body = await boundedBody(
      await ctx.request(url, undefined, "application/vnd.github.raw+json"),
    );
    if (!body || body.includes(0)) return;
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(body);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      recordHandledException("file-context", error);
    }
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(error instanceof RepositoryError) ||
      ![403, 404].includes(error.status ?? 0)
    )
      throw error;
    recordHandledException("file-context", error);
  }
}
