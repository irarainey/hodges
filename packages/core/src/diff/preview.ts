import { createHash } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { FileSummary } from "../pulls/context";
import type { ProviderFile } from "../pulls/snapshots/patches";
import { excludedFileCategory } from "../review/reports/risk";
import type { FileChange, FilePatch } from "./patch";

export const reviewPatchChars = 24_000;
export const displayPatchChars = 512_000;
export const previewKind = "file-preview-v5";
export function incompleteHunk(patch: string) {
  let old = 0,
    next = 0,
    inside = false;
  for (let cursor = 0; cursor < patch.length; ) {
    const nl = patch.indexOf("\n", cursor);
    const line = patch.slice(cursor, nl < 0 ? patch.length : nl);
    cursor = nl < 0 ? patch.length : nl + 1;
    if (line.startsWith("@@")) {
      if (old || next) return true;
      const m = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
      if (!m) return true;
      old = Number(m[1] ?? 1);
      next = Number(m[2] ?? 1);
      inside = true;
    } else if (inside && line.trimEnd() !== "\\ No newline at end of file") {
      if (line[0] !== "+") old--;
      if (line[0] !== "-") next--;
      if (old < 0 || next < 0) return true;
    }
  }
  return old !== 0 || next !== 0;
}
export interface StoredPreview {
  stamp: string;
  change: FilePatch & { revision?: string };
  before?: string;
  after?: string;
}

export function removed(status: string) {
  return status
    .split(",")
    .some((flag) => /^(?:delete|deleted|removed)$/i.test(flag.trim()));
}
export function modified(status: string) {
  return !removed(status) && !/^(?:added|add)$/i.test(status);
}

export function renamed(
  file: FileSummary,
): file is FileSummary & { previousPath: string } {
  return (
    !!file.previousPath &&
    file.previousPath !== file.path &&
    file.status.split(",").some((flag) => /^renamed?$/i.test(flag.trim()))
  );
}

export function boundedPatch(
  file: FileSummary & { revision?: string },
  source: string,
  incomplete = false,
  contentId?: string,
  partialId?: string,
  display = false,
): FilePatch & { revision?: string } {
  const patch = source.slice(0, reviewPatchChars).split("\n", 800).join("\n");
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
  const extra =
    display && partial
      ? source
          .slice(patch.length, displayPatchChars)
          .split("\n", 10_000)
          .join("\n")
      : "";
  return {
    ...file,
    kind: "patch",
    patch,
    partial,
    fingerprint,
    ...(extra && {
      extra,
      displayComplete:
        !incomplete && source.length === patch.length + extra.length,
    }),
  };
}

export function githubPreview(
  entry: ProviderFile,
  revision?: string,
  display = false,
): FileChange {
  const file = { ...entry.file, revision };
  const { patch, additions, deletions, sha } = entry.row;
  if (typeof patch !== "string" || !patch)
    return {
      ...file,
      kind: "unavailable",
      reason:
        "GitHub supplied no text diff. The file may be binary, too large, or renamed without text changes.",
    };
  const incomplete =
    (typeof additions === "number" &&
      (patch.match(/^\+/gm)?.length ?? 0) < additions) ||
    (typeof deletions === "number" &&
      (patch.match(/^-/gm)?.length ?? 0) < deletions);
  const blob = typeof sha === "string" ? sha : undefined;
  return boundedPatch(
    file,
    patch,
    incomplete,
    typeof entry.row.patchId === "string"
      ? `${blob ?? ""}:${entry.row.patchId}`
      : modified(file.status)
        ? blob
        : undefined,
    blob ?? revision,
    display,
  );
}

export function savePreview(
  store: CacheScope,
  url: string,
  number: number,
  preview: StoredPreview,
) {
  store.set(
    url,
    previewKind,
    JSON.stringify([number, preview.change.path]),
    preview,
  );
}

// Only called after the provider has confirmed the listing's head and base.
export function seedGithubPreviews(
  store: CacheScope,
  url: string,
  number: number,
  stamp: string,
  revision: string | undefined,
  entries: ProviderFile[],
) {
  let count = 0,
    bytes = 0;
  for (const entry of entries) {
    if (excludedFileCategory(entry.file.path) || !entry.row.patch) continue;
    const change = githubPreview(entry, revision);
    if (change.kind !== "patch" || change.partial || entry.row.providerPartial)
      continue;
    bytes += Buffer.byteLength(change.patch);
    if (++count > 128 || bytes > 2_000_000) break;
    savePreview(store, url, number, { stamp, change });
  }
}
