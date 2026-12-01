import type { ApiClient } from "../contracts/api";

export type Activity =
  | keyof ApiClient
  | "reviewFile"
  | "reviewCommit"
  | "application"
  | "openSetup"
  | "openWorkspace"
  | "filterPullQueue"
  | "toggleFileGroup"
  | "openDocumentation"
  | "openProviderPage"
  | "windowControl"
  | "copyDeviceCode"
  | "copyText"
  | "cancelRequest"
  | "unknownRequest"
  | "startModelRuntime"
  | "assessFile"
  | "validateFinding"
  | "assessPull"
  | "assessCommit"
  | "checkDescription"
  | "answerQuestion"
  | "combineModelReviews";
export type Outcome =
  | "completed"
  | "pending"
  | "failed"
  | "denied"
  | "cancelled"
  | "timedOut";
export type FinishActivity = (
  outcome: Outcome,
  httpStatus?: number,
  cause?: unknown,
) => void;
type Source = "web" | "desktop" | "server";
export type LogSink = (line: string, failure: boolean) => void;

export const consoleSink: LogSink = (line, failure) => {
  if (failure) console.error(line);
  else console.info(line);
};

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

export function activityLog(source: Source, write: LogSink = consoleSink) {
  let sequence = 0;
  function begin(action: Activity): FinishActivity {
    const operation = ++sequence;
    const started = performance.now();
    const fixed = { source, action, operation };
    write(
      JSON.stringify({
        time: new Date().toISOString(),
        ...fixed,
        outcome: "started",
      }),
      false,
    );
    let finished = false;
    return (outcome, httpStatus, cause) => {
      if (finished) return;
      finished = true;
      write(
        JSON.stringify({
          time: new Date().toISOString(),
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
        }),
        outcome === "failed" || outcome === "timedOut",
      );
    };
  }
  return begin;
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
