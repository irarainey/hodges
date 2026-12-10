import type { PullEvidence } from "../overview/evidence";

export const directOverviewReceiptThreshold = 8;

export function overviewReceiptSource(evidence?: PullEvidence) {
  if (evidence?.scope !== "whole PR") return;
  if (evidence.groupOutcomes)
    return { name: "groupOutcomes", inputs: evidence.groupOutcomes };
  if (evidence.coverage.reviewed >= directOverviewReceiptThreshold)
    return { name: "changes", inputs: evidence.changes };
}

// Several inputs can support one effect, and one input can support several.
export function coversEveryInput(
  refs: unknown,
  count: number,
  required?: (index: number) => boolean,
): refs is number[][] {
  if (!Array.isArray(refs)) return false;
  const seen = new Set<number>();
  for (const indexes of refs) {
    if (!Array.isArray(indexes)) return false;
    for (const index of indexes) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= count)
        return false;
      seen.add(index);
    }
  }
  if (!required) return seen.size === count;
  for (let i = 0; i < count; i++) if (required(i) && !seen.has(i)) return false;
  return true;
}
