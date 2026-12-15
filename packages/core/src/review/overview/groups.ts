import { digest as cacheKey, profileKey } from "../../cache/profile";
import { retain } from "../../cache/retention";
import type { BatchProgress } from "../../contracts/review-options";
import { recordReviewMetric } from "../../observability/review-metrics";
import { chunkStage } from "../files/chunk-stage";
import type { ReviewJob } from "../job";
import { reviewWithModels } from "../models/rubberduck";
import { ReviewError, ReviewFormatError } from "../reports/errors";
import type { FileFinding } from "../reports/file-findings";
import { coversEveryInput } from "../reports/input-coverage";
import { parseData } from "../reports/json";
import { isReviewProse } from "../reports/prose";
import type { SessionReviewSlots } from "../scheduler";
import { batchBytes, overviewBatches } from "./batches";
import type { ChangeEvidence, DigestFinding, PullEvidence } from "./evidence";
import { digest, digestRow, displayPath, jsonBytes } from "./evidence-digest";
import { sourcePaths, withSourcePaths } from "./provenance";

export type OverviewNote = { path: string; summary: string };
export type OverviewInput = OverviewNote | (OverviewNote & DigestFinding);
export type FindingCounts = Partial<Record<FileFinding["kind"], number>>;
export interface OverviewGrouping {
  slots: SessionReviewSlots;
  combine: (inputs: OverviewInput[]) => Promise<OverviewNote[]>;
  progress?: (groups: BatchProgress) => Promise<void>;
  prepare?: () => Promise<
    { profile: string; notes: Map<string, OverviewNote[]> } | undefined
  >;
}

export function overviewGrouping(
  job: Pick<
    ReviewJob,
    "engine" | "slots" | "credentials" | "signal" | "guidance" | "reviewers"
  >,
  progress: OverviewGrouping["progress"],
  checkSource?: () => Promise<Map<string, OverviewNote[]> | undefined>,
): OverviewGrouping | undefined {
  const { engine, slots, credentials, signal, guidance } = job;
  if (!engine.combineOverviewGroup) return;
  const combineGroup = engine.combineOverviewGroup.bind(engine);
  return {
    slots,
    progress,
    prepare:
      checkSource &&
      (async () => {
        const notes = await checkSource();
        signal.throwIfAborted();
        if (!notes) return;
        const selected = (await job.reviewers()).models[0];
        const model =
          selected ??
          (credentials.mode === "byok" ? credentials.model : undefined);
        // The SDK chooses the default Copilot model; we cannot verify it on a cache hit.
        if (!model) return;
        const profile = cacheKey([
          profileKey(model, undefined, guidance),
          credentials.mode === "byok"
            ? [credentials.provider, credentials.baseUrl]
            : credentials.mode,
        ]);
        return { notes, profile };
      }),
    async combine(inputs) {
      const { value } = await reviewWithModels<OverviewNote[]>(
        (await job.reviewers()).models.slice(0, 1),
        slots,
        signal,
        (id, ..._drafts) =>
          combineGroup(credentials, inputs, signal, id, guidance),
        { retryFileFormat: true },
      );
      return value;
    },
  };
}

const noteBytes = 4_800;
const finalNoteBytes = 14_000;

// The first path orients the model; full membership stays on the host.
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
    notes.push(
      withSourcePaths(
        {
          path: inputs[refs[index][0]].path,
          summary: outcome.summary.trim(),
        },
        refs[index].flatMap((ref) => [...sourcePaths(inputs[ref])]),
      ),
    );
  }
  if (jsonBytes(notes) > noteBytes)
    throw new ReviewFormatError(
      "Shorten the outcome summaries. Keep distinct effects and their input indexes; the combined notes including representative paths must fit in 4800 UTF-8 bytes.",
    );
  return notes;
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
    fileInputs(
      withSourcePaths({ ...row, summary: part.join("") }, sourcePaths(row)),
    ),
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

  const cache = await grouping.prepare?.();
  signal.throwIfAborted();
  reviews.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const findings: FindingCounts = {};
  const inputs = reviews.flatMap((c) => {
    for (const f of c.review.findings)
      findings[f.kind] = (findings[f.kind] ?? 0) + 1;
    return fileInputs(
      withSourcePaths({ ...digestRow(c), summary: c.review.summary }, [c.path]),
    );
  });
  const combine = async (group: OverviewInput[]) => {
    const key =
      cache && cacheKey([cache.profile, group, group.map(sourcePaths)]);
    const saved = key && cache?.notes.get(key);
    if (saved) {
      recordReviewMetric("overviewGroupCacheHits");
      return saved;
    }
    const result = await grouping.combine(group);
    signal.throwIfAborted();
    if (!result.length || jsonBytes(result) > noteBytes)
      throw new ReviewError(
        "The overview group returned empty or oversized notes. Retry the overview.",
      );
    if (key && cache) retain(cache.notes, key, result, 64);
    return result;
  };
  const leaves = overviewBatches(inputs);
  let completed = 0;
  await grouping.progress?.({ completed, total: leaves.length });
  let notes = await chunkStage(
    leaves.length,
    grouping.slots,
    signal,
    async (i) => {
      const result = await combine(leaves[i]);
      signal.throwIfAborted();
      await grouping.progress?.({
        completed: ++completed,
        total: leaves.length,
      });
      return result;
    },
  );
  // Pack whole child groups, then present every child outcome as an input.
  // Validated child groups are <= 4800 bytes, so each level can combine peers.
  while (jsonBytes(notes.flat()) > finalNoteBytes) {
    const level = notes;
    notes = await chunkStage(
      Math.ceil(level.length / 4),
      grouping.slots,
      signal,
      async (i) => {
        const children = level.slice(i * 4, (i + 1) * 4);
        return children.length === 1 ? children[0] : combine(children.flat());
      },
    );
  }
  signal.throwIfAborted();
  evidence.groupOutcomes = notes.flat();
  evidence.coverage.groupedFiles = reviews.length;
  if (Object.keys(findings).length) evidence.findingsByKind = findings;
  // Keep the original file severity counts and anchored findings independent
  // of model-written notes. Repack direct examples in the remaining space.
  digest(evidence, changes, limit);
}
