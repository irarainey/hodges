import { diagnosticMetrics, rendererExitReason } from "./diagnostic-details";
import type { Activity, ActivityRecord, Outcome } from "./diagnostic-record";

export {
  type Activity,
  type ActivityRecord,
  diagnosticConsole,
  diagnosticLine,
  isRendererRecord,
  type Outcome,
} from "./diagnostic-record";
export type FinishActivity = (
  outcome: Outcome,
  httpStatus?: number,
  cause?: unknown,
  details?: {
    metrics?: Readonly<Record<string, number>>;
    rendererExit?: string;
  },
) => void;
export type LogSink = (record: ActivityRecord) => void;
const ignore: FinishActivity = () => {};

// Only return fixed categories. SDK exceptions can contain an entire upstream
// response, credentials, paths or prompts, including in their nested cause.
function diagnostic(cause: unknown) {
  if (!(cause instanceof Error)) return;
  if (/trust store|certificate|\bTLS\b/i.test(cause.message)) return "tls";
  if (/not authenticated|unauthorized/i.test(cause.message))
    return "authentication";
  if (/ECONNREFUSED|ENOTFOUND|fetch failed/i.test(cause.message))
    return "network";
}

export function failureOutcome(error: unknown, signal?: AbortSignal): Outcome {
  const cause: unknown = signal?.aborted ? signal.reason : error;
  if (cause instanceof Error && cause.name === "TimeoutError")
    return "timedOut";
  if (
    signal?.aborted ||
    (cause instanceof Error && cause.name === "AbortError")
  )
    return "cancelled";
  return "failed";
}

export function activityLog(source: ActivityRecord["source"], sink?: LogSink) {
  let sequence = 0;
  let generation = 0;
  function begin(action: Activity): FinishActivity {
    const write = sink;
    if (!write) return ignore;
    const session = generation;
    const operation = ++sequence;
    const started = performance.now();
    const fixed = { source, action, operation };
    write({ ...fixed, outcome: "started" });
    let finished = false;
    return (outcome, httpStatus, cause, details) => {
      if (finished || session !== generation) return;
      finished = true;
      write({
        ...fixed,
        outcome,
        durationMs: Math.round(performance.now() - started),
        httpStatus:
          typeof httpStatus === "number" &&
          Number.isInteger(httpStatus) &&
          httpStatus >= 100 &&
          httpStatus <= 599
            ? httpStatus
            : undefined,
        reason: outcome === "failed" ? diagnostic(cause) : undefined,
        ...(action === "reviewExecution" &&
          source !== "web" &&
          details?.metrics && {
            metrics: diagnosticMetrics(details.metrics),
          }),
        ...(action === "rendererExit" &&
          source === "desktop" && {
            rendererExit: rendererExitReason(details?.rendererExit),
          }),
      });
    };
  }
  return Object.assign(begin, {
    setSink(write?: LogSink) {
      const previous = sink;
      if (write !== previous) generation++;
      sink = write;
      return previous;
    },
  });
}

export async function trackWork<T>(
  begin: ReturnType<typeof activityLog> | undefined,
  action: Activity,
  signal: AbortSignal,
  run: () => Promise<T>,
) {
  const finish = begin?.(action);
  try {
    const result = await run();
    finish?.(
      signal.aborted ? failureOutcome(signal.reason, signal) : "completed",
    );
    return result;
  } catch (error) {
    finish?.(failureOutcome(error, signal), undefined, error);
    throw error;
  }
}
