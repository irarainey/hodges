import { failureOutcome } from "@workspace/core/activity-log";
import { ReviewError } from "@workspace/core/pull-report";
import {
  PullDetailError,
  RepositoryAccessError,
  RepositoryError,
  RepositoryRateLimitError,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import type { Context } from "hono";
import { compressibleJson } from "../http/json";
import { type ActivityEnv, activityStream } from "../observability/activity";

export function repositoryFailure(error: unknown, sessionEnded: AbortSignal) {
  if (sessionEnded.aborted)
    return {
      status: 401 as const,
      body: { error: "Your session ended. Sign in again.", reconnect: true },
    };
  if (error instanceof RepositoryAccessError)
    return {
      status: 400 as const,
      body: { error: error.message, reconnect: true },
    };
  if (error instanceof RepositoryRateLimitError)
    return {
      status: 429 as const,
      body: { error: error.message, retryAfterMs: error.retryAfterMs },
    };
  if (error instanceof StaleFileDiffError)
    return { status: 412 as const, body: { error: error.message } };
  if (error instanceof PullDetailError)
    return {
      status: 400 as const,
      body: { error: error.message, code: PullDetailError.code },
    };
  if (error instanceof RepositoryError)
    return { status: 400 as const, body: { error: error.message } };
  if (error instanceof ReviewError)
    return { status: 502 as const, body: { error: error.message } };
}

export async function readRepositoryResponse<P, T>(
  c: Context<ActivityEnv>,
  signal: AbortSignal,
  sessionEnded: AbortSignal,
  read: (
    signal: AbortSignal,
    onPreview?: (preview: P) => Promise<void>,
  ) => Promise<T>,
  event: "preview" | "progress" = "preview",
) {
  c.header("Vary", "Accept", { append: true });
  if (c.req.header("Accept") !== "text/event-stream") {
    const result = await read(signal);
    signal.throwIfAborted();
    return compressibleJson(c, result);
  }
  return activityStream(c, async (stream) => {
    const disconnect = new AbortController();
    const lifetime = AbortSignal.any([signal, disconnect.signal]);
    stream.onAbort(() => disconnect.abort());
    try {
      const result = await read(lifetime, (preview) => {
        lifetime.throwIfAborted();
        return stream.writeSSE({
          event,
          data: JSON.stringify(preview),
        });
      });
      lifetime.throwIfAborted();
      await stream.writeSSE({ event: "done", data: JSON.stringify(result) });
    } catch (error) {
      const failure = repositoryFailure(error, sessionEnded);
      c.var.finish(
        failure?.body.reconnect ? "denied" : failureOutcome(error, lifetime),
        failure?.status,
        error,
      );
      if (!stream.aborted)
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({
            status: failure?.status ?? 500,
            ...failure?.body,
          }),
        });
    } finally {
      disconnect.abort();
    }
  });
}
