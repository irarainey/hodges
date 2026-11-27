import {
  defaultReviewConcurrency,
  type ReviewReport,
  reviewConcurrency,
} from "@workspace/core/contracts";

let running = 0;
let limit: number = defaultReviewConcurrency;
const waiting: Array<() => void> = [];

function drain() {
  while (running < limit && waiting.length) {
    const start = waiting.shift();
    if (start) {
      running++;
      start();
    }
  }
}

export function validReviewLimit(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= reviewConcurrency;
}

export function setQueueLimit(value: number) {
  if (!validReviewLimit(value))
    throw new RangeError("Invalid concurrent review limit.");
  limit = value;
  drain();
}

export async function queueSummary<T extends ReviewReport>(
  signal: AbortSignal,
  run: () => Promise<T>,
) {
  signal.throwIfAborted();
  if (running < limit) running++;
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
    running--;
    drain();
  }
}
