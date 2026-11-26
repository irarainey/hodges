import { readFileSync } from "node:fs";
import {
  type CachedFileReport,
  type Credentials,
  type ReviewBudget,
  type ReviewLength,
  reviewBudget,
} from "../src/contracts";
import { CopilotService } from "../src/copilot";
import type { FilePatch } from "../src/file-change";
import { formatReviewInstructions } from "../src/prompts";
import { parsePullReport, ReviewFormatError } from "../src/pull-report";

const template = readFileSync(
  new URL("./batch-review.md", import.meta.url),
  "utf8",
);
export const batchLimit = 2;
const fileBytes = 2_048;
const batchBytes = 3_072;

function isChangedLine(line: string) {
  return /^[+-]\s*\S/u.test(line) && !/^(?:\+\+\+|---) /u.test(line);
}

// Experiment only: never clip or silently omit an ineligible file.
export function batchEvidence(changes: readonly FilePatch[]) {
  if (
    !changes.length ||
    changes.length > batchLimit ||
    new Set(changes.map((f) => f.path)).size !== changes.length
  )
    throw new Error("Expected one bounded batch of distinct files.");
  const files = changes.map(
    ({ path, previousPath, status, patch, partial }) => {
      if (
        partial ||
        Buffer.byteLength(patch) > fileBytes ||
        !patch.split(/\r?\n/u).some(isChangedLine)
      )
        throw new Error(
          "Only complete small patches are eligible for batching.",
        );
      return { path, previousPath, status, patch, partial };
    },
  );
  if (Buffer.byteLength(JSON.stringify(files)) > batchBytes)
    throw new Error("Batch evidence exceeds the combined byte budget.");
  return files;
}

export function parseBatch(
  content: string,
  changes: readonly FilePatch[],
  budget: ReviewBudget,
  model?: string,
): CachedFileReport[] {
  let rows: unknown;
  try {
    rows = JSON.parse(content);
  } catch {
    throw new ReviewFormatError("Return a JSON array of file reviews.");
  }
  if (!Array.isArray(rows) || rows.length !== changes.length)
    throw new ReviewFormatError("Return exactly one review per input file.");
  const byPath = new Map(
    changes.map((change, index) => [change.path, { change, index }]),
  );
  const reports: CachedFileReport[] = [];
  for (const row of rows) {
    if (
      !row ||
      typeof row !== "object" ||
      Object.keys(row).length !== 3 ||
      typeof row.path !== "string" ||
      typeof row.evidence !== "string" ||
      !("report" in row)
    )
      throw new ReviewFormatError(
        "Each entry needs only path, evidence and report.",
      );
    const slot = byPath.get(row.path);
    if (!slot || reports[slot.index])
      throw new ReviewFormatError("Return every original file path once.");
    const { change, index } = slot;
    if (
      !isChangedLine(row.evidence) ||
      !change.patch.split(/\r?\n/u).includes(row.evidence)
    )
      throw new ReviewFormatError(
        "Quote a changed line from this entry's own file.",
      );
    reports[index] = {
      path: change.path,
      fingerprint: change.fingerprint,
      report: { ...parsePullReport(JSON.stringify(row.report), budget), model },
    };
  }
  return reports;
}

// This subclass is not imported by either host or the production review pipeline.
export class BatchExperiment extends CopilotService {
  constructor(stateDirectory: string) {
    super({ stateDirectory, loopbackOnly: true });
  }

  summariseBatch(
    input: Credentials,
    changes: readonly FilePatch[],
    signal: AbortSignal,
    length: ReviewLength,
  ) {
    const budget = reviewBudget("file", length);
    return this.assessEvidence(
      input,
      signal,
      {
        name: "get_file_diffs",
        description: "Read the independent small file patches in this batch.",
        evidence: batchEvidence(changes),
        instruction: formatReviewInstructions(template, budget),
        prompt: "Read get_file_diffs and return the independent reviews.",
      },
      (content, model) => parseBatch(content, changes, budget, model),
    );
  }
}
