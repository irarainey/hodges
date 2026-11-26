import { defaultReviewConcurrency, reviewConcurrency } from "./contracts";
import { RepositoryError } from "./repositories";

export function validatedConcurrency(value: unknown) {
  if (value === undefined) return defaultReviewConcurrency;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > reviewConcurrency
  )
    throw new RepositoryError(
      `Concurrent reviews must be between 1 and ${reviewConcurrency}.`,
    );
  return value;
}

let hostRunning = 0;
const waiting = new Set<() => boolean>();
function drain() {
  for (const start of waiting) {
    if (hostRunning >= reviewConcurrency) break;
    if (start()) waiting.delete(start);
  }
}

// Acquire both permits together so a request waiting on another session
// does not reserve capacity or bypass a subsequently lowered session limit.
export class SessionReviewSlots {
  private running = 0;
  private limit: number = defaultReviewConcurrency;
  get capacity() {
    return this.limit;
  }

  setLimit(limit: number) {
    this.limit = validatedConcurrency(limit);
    drain();
  }
  runIfAvailable(signal: AbortSignal, task: () => Promise<void>) {
    if (this.running < this.limit && hostRunning < reviewConcurrency)
      return this.run(signal, task);
  }
  async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        if (this.running >= this.limit) return false;
        this.running++;
        hostRunning++;
        signal.removeEventListener("abort", abort);
        resolve();
        return true;
      };
      const abort = () => {
        waiting.delete(start);
        reject(signal.reason);
      };
      waiting.add(start);
      signal.addEventListener("abort", abort, { once: true });
      drain();
    });
    try {
      signal.throwIfAborted();
      return await task();
    } finally {
      this.running--;
      hostRunning--;
      drain();
    }
  }
}

export const hostModelSlots = new SessionReviewSlots();
