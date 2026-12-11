import { reviewRequestTimeout } from "./models/policy";
import { setModelDeadline } from "./models/request-deadline";
import { ReviewTimeoutError } from "./reports/parse";

export interface ReviewLifetime {
  signal: AbortSignal;
  stop: (error: unknown) => void;
  blockCompleted?: () => void;
}

export async function withReviewLifetime<T>(
  parent: AbortSignal,
  model: string | undefined,
  file: boolean,
  run: (lifetime: ReviewLifetime) => Promise<T>,
) {
  parent.throwIfAborted();
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  const stop = (error: unknown) => controller.abort(error);
  const timeoutMs = reviewRequestTimeout(model, file);
  const timer = setTimeout(() => stop(new ReviewTimeoutError()), timeoutMs);
  setModelDeadline(signal, timeoutMs);
  try {
    const result = await run({
      signal,
      stop,
      blockCompleted: file
        ? () => {
            timer.refresh();
            setModelDeadline(signal, timeoutMs);
          }
        : undefined,
    });
    signal.throwIfAborted();
    return result;
  } catch (error) {
    // A sibling may unwind with AbortError before the original failure returns.
    signal.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
