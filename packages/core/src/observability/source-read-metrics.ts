import { AsyncLocalStorage } from "node:async_hooks";
import { recordReviewMetric } from "./review-metrics";

type SourceReadPhase = "snapshot" | "fileEvidence" | "freshness";
const phase = new AsyncLocalStorage<SourceReadPhase>();

export function withSourceReadPhase<T>(name: SourceReadPhase, run: () => T) {
  return phase.run(name, run);
}

export interface SourceReadTotals {
  reads: number;
  readMs: number;
}

export type SourceReadObserver = SourceReadTotals | (() => void);

async function timeRead<T>(
  send: () => Promise<T>,
  finish: (ms: number) => void,
) {
  const start = performance.now();
  try {
    return await send();
  } finally {
    finish(performance.now() - start);
  }
}

// Count attempts, including retries, at dispatch. Time just the fetch, not
// model work or local processing in the surrounding review phase.
export function trackSourceRead<T>(
  send: () => Promise<T>,
  observer?: SourceReadObserver,
) {
  if (typeof observer === "function") {
    observer();
    return send();
  }
  if (observer) {
    observer.reads++;
    return timeRead(send, (ms) => {
      observer.readMs += ms;
    });
  }
  recordReviewMetric("sourceReads");
  const name = phase.getStore();
  if (!name) return send();
  recordReviewMetric(`${name}Reads`);
  return timeRead(send, (ms) => recordReviewMetric(`${name}ReadMs`, ms));
}

export function creditPreparedSnapshot({ reads, readMs }: SourceReadTotals) {
  recordReviewMetric("sourceReads", reads);
  recordReviewMetric("snapshotReads", reads);
  recordReviewMetric("snapshotReadMs", readMs);
  recordReviewMetric("preparedSnapshotReads", reads);
  recordReviewMetric("preparedSnapshotReadMs", readMs);
}
