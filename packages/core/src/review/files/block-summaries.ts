import { digest } from "../../cache/profile";
import { retain } from "../../cache/retention";
import type { SessionReviewSlots } from "../scheduler";
import { chunkStage } from "./chunk-stage";

type Summary = { summary: string; model?: string };

// Keep short block explanations together without sending unbounded text.
// Always admit a pair so even two unusually long summaries can be reduced.
function summaryGroups(summaries: string[]) {
  const groups: string[][] = [];
  let group: string[] = [];
  let bytes = 2;
  for (const summary of summaries) {
    const size = Buffer.byteLength(JSON.stringify(summary)) + 1;
    if (group.length >= 2 && (bytes + size > 24_000 || group.length === 32)) {
      groups.push(group);
      group = [];
      bytes = 2;
    }
    group.push(summary);
    bytes += size;
  }
  groups.push(group);
  return groups;
}

export async function combineBlockSummaries(
  summaries: string[],
  slots: SessionReviewSlots,
  signal: AbortSignal,
  model: string | undefined,
  checkpoint: Map<string, Summary> | undefined,
  combine: (group: string[]) => Promise<Summary>,
) {
  const models = new Set<string>();
  while (summaries.length > 1) {
    const groups = summaryGroups(summaries);
    const results = await chunkStage(
      groups.length,
      slots,
      signal,
      async (i) => {
        const group = groups[i];
        if (group.length === 1) return { summary: group[0] };
        // Rechecked blocks may now have different text, even at the same revision.
        const key = checkpoint && digest([model, group]);
        const saved = key && checkpoint?.get(key);
        if (saved) return saved;
        const result = await combine(group);
        signal.throwIfAborted();
        if (checkpoint && key) retain(checkpoint, key, result, 128);
        return result;
      },
    );
    for (const result of results) if (result.model) models.add(result.model);
    summaries = results.map((r) => r.summary);
  }
  return { summary: summaries[0], models };
}
