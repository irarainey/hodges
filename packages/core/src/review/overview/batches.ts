import { ReviewError } from "../reports/errors";
import { jsonBytes } from "./evidence-digest";
import type { OverviewInput } from "./groups";

export const batchBytes = 48_000;

export function overviewBatches(items: OverviewInput[]) {
  // Charge one separator per item and one byte for the enclosing array:
  // the last item's separator pays for the other bracket.
  const sizes = items.map((item) => jsonBytes(item) + 1);
  let largest = 0;
  for (const size of sizes) largest = Math.max(largest, size);
  if (largest + 1 > batchBytes)
    throw new ReviewError("One overview input exceeds the group size limit.");

  function boundaries(limit: number) {
    const ends: number[] = [];
    let start = 0;
    let bytes = 1;
    for (const [i, size] of sizes.entries()) {
      if (i - start === 48 || bytes + size > limit) {
        ends.push(i);
        start = i;
        bytes = 1;
      }
      bytes += size;
    }
    if (items.length) ends.push(items.length);
    return ends;
  }

  let ends = boundaries(batchBytes);
  if (ends.length > 1) {
    // Greedy packing gives the minimum call count. Find the smallest byte
    // limit that still achieves it, without reordering or reserializing inputs.
    const count = ends.length;
    let low = largest + 1;
    let high = batchBytes;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = boundaries(mid);
      if (candidate.length > count) low = mid + 1;
      else {
        high = mid;
        ends = candidate;
      }
    }
  }
  return ends.map((end, i) => items.slice(ends[i - 1] ?? 0, end));
}
