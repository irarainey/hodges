import { failureOutcome } from "@workspace/core/activity-log";
import {
  noteHostFailure,
  recordAccountContext,
} from "@workspace/core/host-diagnostics";
import { ModelRetryDeferredError } from "@workspace/core/pull-report";
import {
  connectionRequestTimeoutMs,
  modelListRequestTimeoutMs,
  modelRequestDeadline,
  RepositoryError,
} from "@workspace/core/repositories";
import {
  hostModelSlots,
  validatedConcurrency,
} from "@workspace/core/review-scheduler";
import type { ServerApp, ServerEngine } from "../app/app";
import { compressibleJson } from "../http/json";
import { activityStream } from "../observability/activity";
import type { CurrentSession } from "../sessions/cookies";

export function registerModelRoutes(
  app: ServerApp,
  engine: ServerEngine,
  currentSession: CurrentSession,
) {
  app.put("/api/review-concurrency", (c) => {
    const session = currentSession(c);
    if (!session)
      return c.json({ error: "Sign in to change active review limits." }, 401);
    try {
      session.slots.setLimit(
        validatedConcurrency(Number(c.req.query("limit"))),
      );
    } catch (error) {
      noteHostFailure(error);
      if (error instanceof RepositoryError)
        return c.json({ error: error.message }, 400);
      throw error;
    }
    return c.body(null, 204);
  });
  app.get("/api/review-models", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    recordAccountContext(credentials);
    if (!session || !credentials)
      return c.json({ error: "Sign in to list review models." }, 401);
    if (session.listingModels)
      return c.json(
        { error: "Already loading review models. Try again shortly." },
        409,
      );
    session.listingModels = true;
    const signal = modelRequestDeadline(modelListRequestTimeoutMs).signal(
      session.lifetime.signal,
      c.req.raw.signal,
    );
    try {
      const models = await hostModelSlots.run(signal, () =>
        engine.listReviewModels(credentials, signal),
      );
      signal.throwIfAborted();
      return compressibleJson(c, models);
    } catch (error) {
      c.var.finish(failureOutcome(error, signal), 502, error);
      return c.json(
        {
          error:
            error instanceof ModelRetryDeferredError
              ? error.message
              : "Could not load review models. Check your connection and try again.",
        },
        502,
      );
    } finally {
      session.listingModels = false;
    }
  });
  app.post("/api/connection", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    recordAccountContext(credentials);
    if (!session || !credentials) return c.text("Sign in first", 401);
    if (session.testingConnection || session.activeReviews)
      return c.text("A model request is already running", 409);
    session.testingConnection = true;
    return activityStream(c, async (stream) => {
      const disconnect = new AbortController();
      stream.onAbort(() => disconnect.abort());
      const signal = modelRequestDeadline(connectionRequestTimeoutMs).signal(
        disconnect.signal,
        session.lifetime.signal,
      );
      let pending = Promise.resolve();
      try {
        await hostModelSlots.run(signal, () =>
          engine.testConnection(
            credentials,
            (text) => {
              pending = pending.then(() =>
                stream.writeSSE({ event: "text", data: JSON.stringify(text) }),
              );
            },
            signal,
          ),
        );
        await pending;
        signal.throwIfAborted();
        await stream.writeSSE({ event: "done", data: "null" });
      } catch (error) {
        c.var.finish(failureOutcome(error, signal), undefined, error);
        if (!stream.aborted)
          await stream.writeSSE({
            event: "error",
            data: JSON.stringify(
              error instanceof ModelRetryDeferredError
                ? error.message
                : "Connection test failed. Check your credentials and model.",
            ),
          });
      } finally {
        session.testingConnection = false;
      }
    });
  });
}
