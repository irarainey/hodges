import { type Activity, failureOutcome } from "@workspace/core/activity-log";
import {
  defaultReviewConcurrency,
  reviewConcurrency,
} from "@workspace/core/contracts";
import { webActivity, webPullActivity } from "./activity";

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

export async function queueSummary<T>(
  action: Extract<Activity, `queue${string}`>,
  {
    signal,
    repository,
    number,
  }: { signal: AbortSignal; repository: string; number?: number },
  run: () => Promise<T>,
) {
  signal.throwIfAborted();
  const admitted =
    number === undefined
      ? webActivity(action)
      : webPullActivity(action, repository, number);
  if (running < limit) running++;
  else {
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener("abort", abort);
        resolve();
      };
      const abort = () => {
        waiting.splice(waiting.indexOf(start), 1);
        admitted(failureOutcome(signal.reason, signal));
        reject(signal.reason);
      };
      waiting.push(start);
      signal.addEventListener("abort", abort, { once: true });
    });
  }
  try {
    admitted(
      signal.aborted ? failureOutcome(signal.reason, signal) : "completed",
    );
    signal.throwIfAborted();
    return await run();
  } finally {
    running--;
    drain();
  }
}
