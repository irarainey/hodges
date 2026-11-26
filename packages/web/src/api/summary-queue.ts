import type { PullReport } from "@workspace/core/contracts";

// Each host allows one model request at a time. Never start a queued summary
// for a view the user has already left.
let tail: Promise<void> = Promise.resolve();
export function queueSummary(
  signal: AbortSignal,
  run: () => Promise<PullReport>,
) {
  const result = tail.then(() => {
    signal.throwIfAborted();
    return run();
  });
  tail = result.then(
    () => {},
    () => {},
  );
  return result;
}
