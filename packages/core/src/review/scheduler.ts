import {
  defaultReviewConcurrency,
  reviewConcurrency,
} from "../contracts/review-options";
import { RepositoryError } from "../repository/errors";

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
const spareListeners = new Set<() => void>();
let spareCheckPending = false;

// Give queued permits and runnable ordinary workers first choice. A release
// in another session can also free a host permit for a waiting block stage.
function notifySpareCapacity() {
  if (!spareListeners.size || spareCheckPending) return;
  spareCheckPending = true;
  setImmediate(() => {
    spareCheckPending = false;
    for (const check of spareListeners) check();
  });
}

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
  private readonly increases = new Set<() => void>();
  get capacity() {
    return this.limit;
  }
  get available() {
    return Math.max(
      0,
      Math.min(this.limit - this.running, reviewConcurrency - hostRunning),
    );
  }

  onSpareCapacity(check: () => void) {
    spareListeners.add(check);
    notifySpareCapacity();
    return () => spareListeners.delete(check);
  }

  setLimit(limit: number) {
    const previous = this.limit;
    this.limit = validatedConcurrency(limit);
    drain();
    if (this.limit > previous) {
      for (const wake of this.increases) wake();
      notifySpareCapacity();
    }
  }

  async runFileWorkers(
    files: number,
    signal: AbortSignal,
    worker: () => Promise<void>,
  ) {
    const parked = new Set<() => void>();
    const wake = () => {
      for (const resume of parked) resume();
      parked.clear();
    };
    let finished = false;
    this.increases.add(wake);
    try {
      const results = await Promise.allSettled(
        Array.from(
          { length: Math.min(files, reviewConcurrency) },
          async (_, lane) => {
            while (!finished && lane >= this.limit)
              await new Promise<void>((resume) => parked.add(resume));
            if (finished) return;
            try {
              await worker();
            } finally {
              // A worker returns only when the file queue is exhausted or stopped.
              finished = true;
              wake();
            }
          },
        ),
      );
      signal.throwIfAborted();
      for (const result of results)
        if (result.status === "rejected") throw result.reason;
    } finally {
      this.increases.delete(wake);
    }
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
      notifySpareCapacity();
    }
  }
}

export const hostModelSlots = new SessionReviewSlots();
