import type { FileReport } from "../contracts/reports";
import type { selectedFile } from "../pulls/changed-files";
import type { FileSummary } from "../pulls/context";
import { removed } from "./preview";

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

export type Selection = Awaited<ReturnType<typeof selectedFile>>;

export function reviewContext(change: ReviewPatch): FileReport["context"] {
  if (removed(change.status)) return "deleted";
  if (change.fileContext !== undefined) return "whole-file";
}
