import { type Activity, failureOutcome } from "@workspace/core/activity-log";
import {
  defaultReviewConcurrency,
  type ReviewProgress,
  reviewConcurrency,
} from "@workspace/core/contracts";
import { computed, shallowReactive } from "vue";
import { webActivity, webPullActivity } from "./activity";

let running = 0;
let limit: number = defaultReviewConcurrency;
const waiting: Array<() => void> = [];

type Job = {
  file: boolean;
  started: boolean;
  filesRunning: number;
  filesQueued: number;
  callsRunning: number;
  callsQueued: number;
};
const jobs = shallowReactive(new Set<Job>());

export const reviewActivity = computed(() => {
  const counts = {
    running: 0,
    filesRunning: 0,
    filesQueued: 0,
    callsRunning: 0,
    callsQueued: 0,
  };
  for (const job of jobs) {
    if (job.file) counts[job.started ? "filesRunning" : "filesQueued"]++;
    else if (job.started) counts.running++;
    counts.filesRunning += job.filesRunning;
    counts.filesQueued += job.filesQueued;
    counts.callsRunning += job.callsRunning;
    counts.callsQueued += job.callsQueued;
  }
  return counts;
});

function trackProgress(job: Job) {
  const started = new Set<string>();
  const finished = new Set<string>();
  return (event: ReviewProgress) => {
    if (event.kind === "model-calls") {
      job.callsRunning = event.running;
      job.callsQueued = event.queued;
      return;
    }
    if (job.file) return;
    if (event.kind === "files-listed") {
      job.filesQueued = event.total;
    } else if (
      event.kind === "synthesis" ||
      event.kind === "checking-description"
    ) {
      job.filesQueued = 0;
      job.filesRunning = 0;
    } else {
      const path = event.kind === "file-done" ? event.file.path : event.path;
      if (finished.has(path)) return;
      // Cached and unavailable files can finish without a start. A block
      // review can send several starts for the same path.
      if (!started.has(path) && job.filesQueued) job.filesQueued--;
      if (event.kind === "file-start") started.add(path);
      else {
        started.delete(path);
        finished.add(path);
      }
      job.filesRunning = started.size;
    }
  };
}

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
  run: (track: (event: ReviewProgress) => void) => Promise<T>,
) {
  signal.throwIfAborted();
  const admitted =
    number === undefined
      ? webActivity(action)
      : webPullActivity(action, repository, number);
  const job = shallowReactive({
    file: action.endsWith("File"),
    started: false,
    filesRunning: 0,
    filesQueued: 0,
    callsRunning: 0,
    callsQueued: 0,
  });
  jobs.add(job);
  const remove = () => jobs.delete(job);
  signal.addEventListener("abort", remove, { once: true });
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
    job.started = true;
    return await run(trackProgress(job));
  } finally {
    signal.removeEventListener("abort", remove);
    remove();
    running--;
    drain();
  }
}
