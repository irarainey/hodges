import type { BranchFile } from "../contracts/branches";
import { boundedPatch, displayPatchChars } from "../diff/preview";
import type { FileSummary } from "../pulls/context";
import { maxSnapshotChars } from "../pulls/snapshots/pull";

export function branchPatches() {
  let remaining = maxSnapshotChars;
  return {
    get full() {
      return remaining === 0;
    },
    take(
      file: FileSummary,
      source: unknown,
      incomplete = false,
      patchId?: unknown,
    ): BranchFile {
      if (typeof source !== "string" || !source || !remaining)
        return { ...file, partial: true };
      const patch = source.slice(0, Math.min(remaining, displayPatchChars));
      remaining -= patch.length;
      const partial = incomplete || source.length !== patch.length;
      const { fingerprint } = boundedPatch(
        file,
        patch,
        partial,
        undefined,
        typeof patchId === "string" ? patchId : undefined,
      );
      return { ...file, patch, partial, fingerprint };
    },
  };
}
