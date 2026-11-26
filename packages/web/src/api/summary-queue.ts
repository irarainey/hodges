import { type PullReport, reviewConcurrency } from "@workspace/core/contracts";

let running = 0;
const waiting: Array<() => void> = [];

export async function queueSummary(
  signal: AbortSignal,
  run: () => Promise<PullReport>,
) {
  signal.throwIfAborted();
  if (running < reviewConcurrency) running++;
  else {
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener("abort", abort);
        resolve();
      };
      const abort = () => {
        waiting.splice(waiting.indexOf(start), 1);
        reject(signal.reason);
      };
      waiting.push(start);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
  try {
    signal.throwIfAborted();
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
