import { createHash } from "node:crypto";
import { createTwoFilesPatch, OMIT_HEADERS } from "diff";
import type { Credentials } from "./contracts";
import {
  type FileSummary,
  fileLookup,
  reviewPatchChars,
  type selectedFile,
} from "./pull-details";
import { RepositoryError, type RepositoryGrant } from "./repositories";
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
export type FileChange = (
  | FilePatch
  | (FileSummary & { kind: "unavailable"; reason: string })
) & { revision?: string };

const maxLines = 800;
const maxItemBytes = 256 * 1024;
type Selection = Awaited<ReturnType<typeof selectedFile>>;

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
): FilePatch {
  const lines = source.slice(0, reviewPatchChars).split("\n", maxLines);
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
  const kind = "file-preview-v1";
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
  const change = await snapshotChange({ ...selected, entry }, signal);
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
  return boundedPatch(file, patch);
}
