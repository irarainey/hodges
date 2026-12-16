import type { BranchFile } from "../contracts/branches";
import {
  boundedBody,
  githubContentsUrl,
  matchesBlob,
  maxCompareBytes,
} from "../diff/file-contents";
import { countPatchChanges } from "../diff/lines";
import { boundedPatch, displayPatchChars, renamed } from "../diff/preview";
import { renamePatch } from "../diff/versions-patch";
import { recordHandledException } from "../observability/host-diagnostics";
import type { FileSummary } from "../pulls/context";
import { maxSnapshotChars } from "../pulls/snapshots/pull";
import { RepositoryError } from "../repository/errors";
import { gitlabRawFileUrl } from "../repository/gitlab-urls";
import { gitObjectIdFor, isGitObjectId } from "../repository/object-id";
import { isPinnedFile } from "../repository/pinned-file";
import { excludedFileCategory } from "../review/reports/risk";
import type { BranchReader } from "./refs";

export async function verifiedBranchRename(
  reader: BranchReader,
  file: FileSummary,
  base: string,
  head: string,
  metadata: Record<string, unknown>,
) {
  const validId = gitObjectIdFor(reader.provider);
  if (
    !renamed(file) ||
    metadata.submodule ||
    !isPinnedFile(file.previousPath, base, validId) ||
    !isPinnedFile(file.path, head, validId)
  )
    return;
  const { root, signal } = reader;
  async function read(url: URL) {
    signal.throwIfAborted();
    const response = await reader.request(
      url,
      undefined,
      reader.provider === "github"
        ? "application/vnd.github.raw+json"
        : "application/octet-stream",
    );
    const body = await boundedBody(response, maxCompareBytes);
    signal.throwIfAborted();
    return body;
  }
  try {
    if (reader.provider === "github") {
      if (!isGitObjectId(metadata.sha)) return;
      const before = await read(
        githubContentsUrl(root, file.previousPath, base),
      );
      if (before && matchesBlob(before, metadata.sha)) return renamePatch(file);
    } else if (reader.provider === "gitlab") {
      const before = await read(
        gitlabRawFileUrl(root, file.previousPath, base),
      );
      if (!before) return;
      const after = await read(gitlabRawFileUrl(root, file.path, head));
      if (after && before.equals(after))
        return renamePatch(file, metadata.modeChange);
    }
  } catch (error) {
    signal.throwIfAborted();
    if (
      !(error instanceof RepositoryError) ||
      ![206, 403, 404].includes(error.status ?? 0)
    )
      throw error;
    recordHandledException("file-diff", error);
  }
}

export function branchPatches(selected?: string) {
  let remaining = maxSnapshotChars;
  const wanted = (path: string) =>
    !excludedFileCategory(path) &&
    (selected === undefined || path === selected);
  return {
    wanted,
    get full() {
      return remaining === 0;
    },
    take(
      file: FileSummary,
      source: unknown,
      incomplete = false,
      patchId?: unknown,
    ): BranchFile {
      if (!wanted(file.path) || typeof source !== "string" || !source)
        return { ...file, partial: true };
      const partial = incomplete || source.length > displayPatchChars;
      const identity = typeof patchId === "string" ? patchId : undefined;
      // An omitted body is not an incomplete provider diff. Keep a witness of
      // the complete file even when its text cannot fit in this comparison.
      if (!partial && source.length > remaining) {
        remaining = 0;
        return {
          ...file,
          partial: true,
          deferred: true,
          fingerprint: boundedPatch(file, source, false, undefined, identity)
            .fingerprint,
          fullChangedLines: countPatchChanges(source),
        };
      }
      if (!remaining) return { ...file, partial: true };
      const patch = source.slice(0, Math.min(remaining, displayPatchChars));
      remaining -= patch.length;
      const { fingerprint } = boundedPatch(
        file,
        source,
        partial,
        undefined,
        identity,
      );
      return { ...file, patch, partial, fingerprint };
    },
  };
}
