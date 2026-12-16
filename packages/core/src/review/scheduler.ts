import {
  defaultReviewConcurrency,
  type ReviewProgress,
  reviewConcurrency,
} from "../contracts/review-options";
import { RepositoryError } from "../repository/errors";
import type { ReviewLifetime } from "./lifetime";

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
type UpdateCalls = (change: {
  running?: number;
  queued?: number;
}) => Promise<void>;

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
  private readonly calls = new WeakMap<AbortSignal, UpdateCalls>();

  // One session can serve several windows. Report only the calls belonging to
  // this review, never the length of the shared host queue.
  trackCalls(
    { signal, stop }: ReviewLifetime,
    report: (event: ReviewProgress) => void | Promise<void>,
  ) {
    let running = 0;
    let queued = 0;
    let sent = Promise.resolve();
    this.calls.set(signal, (change) => {
      running += change.running ?? 0;
      queued += change.queued ?? 0;
      const event = { kind: "model-calls" as const, running, queued };
      sent = sent
        .then(() => {
          signal.throwIfAborted();
          return report(event);
        })
        .catch(stop);
      return sent;
    });
  }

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
  run<T>(signal: AbortSignal, task: () => Promise<T>) {
    return this.schedule(signal, task);
  }

  // Runtime preparation and model discovery share slots but aren't assessments.
  runModel<T>(
    signal: AbortSignal,
    onStart: () => Promise<void>,
    task: () => Promise<T>,
  ) {
    return this.schedule(signal, task, onStart);
  }

  private async schedule<T>(
    signal: AbortSignal,
    task: () => Promise<T>,
    startModel?: () => Promise<void>,
  ): Promise<T> {
    signal.throwIfAborted();
    const update = startModel && this.calls.get(signal);
    let queued = false;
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
      if (update && waiting.has(start)) {
        queued = true;
        void update({ queued: 1 });
      }
    });
    let started = false;
    try {
      signal.throwIfAborted();
      if (startModel) await startModel();
      started = true;
      void update?.({ running: 1, queued: queued ? -1 : 0 });
      return await task();
    } finally {
      this.running--;
      hostRunning--;
      const finished = update?.({
        running: started ? -1 : 0,
        queued: queued && !started ? -1 : 0,
      });
      drain();
      notifySpareCapacity();
      if (finished) await finished;
    }
  }
}

export const hostModelSlots = new SessionReviewSlots();
