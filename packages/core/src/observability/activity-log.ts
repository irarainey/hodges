import { diagnosticMetrics } from "./diagnostic-details";
import type { Activity, ActivityRecord, Outcome } from "./diagnostic-record";
import { exceptionDetails } from "./exception-details";
import { type FailureReason, failureReason } from "./failure";

export {
  type Activity,
  type ActivityRecord,
  diagnosticConsole,
  diagnosticLine,
  isRendererRecord,
  type Outcome,
} from "./diagnostic-record";
export { pullDiagnosticKey } from "./pull-correlation";
export type FinishActivity = (
  outcome: Outcome,
  httpStatus?: number,
  cause?: unknown,
  details?: {
    metrics?: Readonly<Record<string, number>>;
    commentCounts?: ActivityRecord["commentCounts"];
    context?: ActivityRecord["context"];
    reason?: FailureReason;
  },
) => void;
export type LogSink = ((record: ActivityRecord) => void) & {
  enabled?: () => boolean;
};
const ignore: FinishActivity = () => {};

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

export function activityLog(
  source: ActivityRecord["source"],
  sink?: LogSink,
  currentPull?: () => string | undefined,
) {
  let sequence = 0;
  let generation = 0;
  function begin(
    action: Activity,
    pullKey = currentPull?.(),
  ): FinishActivity & { readonly operation?: number } {
    const write = sink;
    if (!write) return ignore;
    const session = generation;
    const operation = ++sequence;
    const started = performance.now();
    const fixed = { source, action, operation, ...(pullKey && { pullKey }) };
    write({ ...fixed, outcome: "started" });
    let finished = false;
    const finish: FinishActivity = (outcome, httpStatus, cause, details) => {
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
        reason:
          outcome === "completed"
            ? undefined
            : cause !== undefined
              ? failureReason(cause)
              : details?.reason,
        ...(source !== "web" &&
          (details?.context || cause !== undefined) && {
            context: {
              ...(cause !== undefined &&
                !details?.context?.description &&
                exceptionDetails(cause)),
              ...details?.context,
            },
          }),
        ...(action === "reviewExecution" &&
          source !== "web" &&
          details?.metrics && {
            metrics: diagnosticMetrics(details.metrics),
          }),
        ...(action === "matchFileComments" &&
          outcome === "completed" &&
          details?.commentCounts && {
            commentCounts: {
              returned: details.commentCounts.returned,
              matched: details.commentCounts.matched,
            },
          }),
      });
    };
    return Object.assign(finish, { operation });
  }
  return Object.assign(begin, {
    enabled: () => !!sink && (sink.enabled?.() ?? true),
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
