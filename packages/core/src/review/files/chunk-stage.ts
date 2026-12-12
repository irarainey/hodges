import type { SessionReviewSlots } from "../scheduler";

const maxActiveBlocks = 4;

export async function chunkStage<T>(
  count: number,
  slots: SessionReviewSlots,
  signal: AbortSignal,
  run: (index: number) => Promise<T>,
  modelsPerBlock = 1,
): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  let active = 0;
  let failure: { error: unknown } | undefined;
  const pending = () => !failure && !signal.aborted && next < count;
  let onCompletion: (() => void) | undefined;
  async function assess(index: number) {
    active++;
    try {
      results[index] = await run(index);
    } catch (error) {
      failure ??= { error };
    } finally {
      active--;
      onCompletion?.();
    }
  }
  function startSpareBlocks() {
    // Each block submits its own model calls. Don't take an outer permit or
    // queue a panel that would occupy the last session or host slot.
    while (
      pending() &&
      active < maxActiveBlocks &&
      (active + 1) * modelsPerBlock < slots.capacity &&
      slots.available > modelsPerBlock
    )
      void assess(next++);
  }
  for (;;) {
    if (!active && pending()) void assess(next++);
    if (!active) break;
    const unsubscribe =
      pending() && active < maxActiveBlocks
        ? slots.onSpareCapacity(startSpareBlocks)
        : undefined;
    await new Promise<void>((resolve) => {
      onCompletion = resolve;
    });
    unsubscribe?.();
  }
  signal.throwIfAborted();
  if (failure) throw failure.error;
  return results;
}
