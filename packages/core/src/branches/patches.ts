import type { BranchFile } from "../contracts/branches";
import { countPatchChanges } from "../diff/lines";
import { boundedPatch, displayPatchChars } from "../diff/preview";
import type { FileSummary } from "../pulls/context";
import { maxSnapshotChars } from "../pulls/snapshots/pull";
import { excludedFileCategory } from "../review/reports/risk";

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
