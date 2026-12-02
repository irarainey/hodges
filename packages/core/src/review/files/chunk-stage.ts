import type { SessionReviewSlots } from "../scheduler";

// Each model call acquires its own permits (including panel/validation calls).
// Don't hold a permit around a chunk, or queue an entire file ahead of its peers.
export async function chunkStage<T>(
  count: number,
  slots: SessionReviewSlots,
  signal: AbortSignal,
  run: (index: number) => Promise<T>,
): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  let failure: { error: unknown } | undefined;
  const active = new Set<Promise<void>>();
  for (;;) {
    while (
      !failure &&
      !signal.aborted &&
      next < count &&
      active.size < 2 &&
      (!active.size || (slots.capacity > 1 && slots.available > 0))
    ) {
      const index = next++;
      const task = run(index)
        .then(
          (result) => {
            results[index] = result;
          },
          (error: unknown) => {
            failure ??= { error };
          },
        )
        .finally(() => active.delete(task));
      active.add(task);
    }
    if (!active.size) break;
    await Promise.race(active);
  }
  signal.throwIfAborted();
  if (failure) throw failure.error;
  return results;
}
