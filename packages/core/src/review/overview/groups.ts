import { chunkStage } from "../files/chunk-stage";
import { ReviewError, ReviewFormatError } from "../reports/errors";
import type { FileFinding } from "../reports/file-findings";
import { coversEveryInput } from "../reports/input-coverage";
import { parseData } from "../reports/parse";
import { isReviewProse } from "../reports/prose";
import type { SessionReviewSlots } from "../scheduler";
import type { ChangeEvidence, DigestFinding, PullEvidence } from "./evidence";
import { digest, digestRow, displayPath, jsonBytes } from "./evidence-digest";

export type OverviewNote = { path: string; summary: string };
export type OverviewInput = OverviewNote | (OverviewNote & DigestFinding);
export type FindingCounts = Partial<Record<FileFinding["kind"], number>>;
export interface OverviewGrouping {
  slots: SessionReviewSlots;
  combine: (inputs: OverviewInput[]) => Promise<OverviewNote[]>;
}

const batchBytes = 48_000;
const noteBytes = 4_800;
const finalNoteBytes = 14_000;

// Each outcome cites the positions of its inputs. Keep its first supporting
// path on the host: a model cannot invent a file or silently skip an input.
export function parseOverviewNotes(text: string, inputs: OverviewInput[]) {
  const { outcomes } = parseData(text);
  const invalid = () =>
    new ReviewFormatError(
      "Return outcomes with plain-language summary and nonempty inputs (zero-based indexes). Account for every input and cite only supplied indexes.",
    );
  if (!Array.isArray(outcomes) || !outcomes.length) throw invalid();
  const refs = outcomes.map((outcome) => outcome?.inputs);
  if (!coversEveryInput(refs, inputs.length)) throw invalid();
  const notes: OverviewNote[] = [];
  for (const [index, outcome] of outcomes.entries()) {
    if (
      !outcome ||
      typeof outcome.summary !== "string" ||
      !outcome.summary.trim() ||
      !isReviewProse(outcome.summary) ||
      !refs[index].length
    )
      throw invalid();
    notes.push({
      path: inputs[refs[index][0]].path,
      summary: outcome.summary.trim(),
    });
  }
  if (jsonBytes(notes) > noteBytes)
    throw new ReviewFormatError(
      "Shorten the outcome summaries. Keep distinct effects and their input indexes; the combined notes including representative paths must fit in 4800 UTF-8 bytes.",
    );
  return notes;
}

function batches<T>(items: T[], maxItems: number) {
  const groups: T[][] = [];
  let group: T[] = [];
  let bytes = 2;
  for (const item of items) {
    const size = jsonBytes(item);
    if (size + 2 > batchBytes)
      throw new ReviewError("One overview input exceeds the group size limit.");
    if (
      group.length &&
      (group.length === maxItems || bytes + size + 1 > batchBytes)
    ) {
      groups.push(group);
      group = [];
      bytes = 2;
    }
    bytes += size + Number(group.length > 0);
    group.push(item);
  }
  if (group.length) groups.push(group);
  return groups;
}

function fileInputs(row: OverviewInput): OverviewInput[] {
  if (jsonBytes([row]) <= batchBytes) return [row];
  // JSON escaping can make even a valid, length-limited summary unusually large.
  const chars = Array.from(row.summary);
  if (chars.length < 2)
    throw new ReviewError(
      "A file assessment exceeds the overview group size limit.",
    );
  const mid = Math.floor(chars.length / 2);
  return [chars.slice(0, mid), chars.slice(mid)].flatMap((part) =>
    fileInputs({ ...row, summary: part.join("") }),
  );
}

export async function coverOverview(
  evidence: PullEvidence,
  changes: ChangeEvidence[],
  limit: number,
  signal: AbortSignal,
  grouping?: OverviewGrouping,
) {
  if (evidence.scope !== "whole PR" || !evidence.coverage.digest) return;
  const reviews = changes.filter((c) => "review" in c);
  const direct = new Map(
    evidence.changes.flatMap((c) =>
      "summary" in c ? [[c.path, c.summary] as const] : [],
    ),
  );
  if (
    reviews.every((c) => direct.get(displayPath(c.path)) === c.review.summary)
  )
    return;
  if (!grouping)
    throw new ReviewError(
      "This engine cannot combine all file reviews for a large PR overview.",
    );

  reviews.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const findings: FindingCounts = {};
  const inputs = reviews.flatMap((c) => {
    for (const f of c.review.findings)
      findings[f.kind] = (findings[f.kind] ?? 0) + 1;
    return fileInputs({ ...digestRow(c), summary: c.review.summary });
  });
  const leaves = batches(inputs, 48);
  const stage = (groups: OverviewInput[][]) =>
    chunkStage(groups.length, grouping.slots, signal, async (i) => {
      const result = await grouping.combine(groups[i]);
      if (!result.length || jsonBytes(result) > noteBytes)
        throw new ReviewError(
          "The overview group returned empty or oversized notes. Retry the overview.",
        );
      return result;
    });
  let notes = await stage(leaves);
  // Pack whole child groups, then present every child outcome as an input.
  // Validated child groups are <= 4800 bytes, so each level can combine peers.
  while (jsonBytes(notes.flat()) > finalNoteBytes) {
    const parents = batches(notes, 4);
    notes = await stage(parents.map((children) => children.flat()));
  }
  signal.throwIfAborted();
  evidence.groupOutcomes = notes.flat();
  evidence.coverage.groupedFiles = reviews.length;
  if (Object.keys(findings).length) evidence.findingsByKind = findings;
  // Keep the original file severity counts and anchored findings independent
  // of model-written notes. Repack direct examples in the remaining space.
  digest(evidence, changes, limit);
}
