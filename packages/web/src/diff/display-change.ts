import type { FileChange, FilePatch } from "@workspace/core/file-change";

// A branch comparison can include a partial patch for display without a reviewable fingerprint.
export type DisplayPatch = Omit<FilePatch, "fingerprint"> & {
  fingerprint?: string;
  revision?: string;
};
export type DisplayChange =
  | DisplayPatch
  | { kind: "deferred"; reason: string; fingerprint?: string }
  | Extract<FileChange, { kind: "unavailable" }>;
