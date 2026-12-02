import { AsyncLocalStorage } from "node:async_hooks";
import type { Http2Bindings, HttpBindings } from "@hono/node-server";
import {
  type Activity,
  activityLog,
  diagnosticConsole,
  type FinishActivity,
  failureOutcome,
  isRendererRecord,
  type LogSink,
} from "@workspace/core/activity-log";
import {
  diagnosticHeader,
  hostFinish,
  withHostDiagnostics,
} from "@workspace/core/host-diagnostics";
import type { Context, MiddlewareHandler } from "hono";
import { getSignedCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import type { ServerApp } from "../app/app";
import { isJsonRequest } from "../http/json";
import type { Sessions } from "../sessions/sessions";

const consent = new AsyncLocalStorage<LogSink | undefined>();
export const serverActivity = activityLog("server", (record) => {
  consent.getStore()?.(record);
});

export function serverDiagnosticOutput(): LogSink {
  let started = false;
  return (record) => {
    if (!started) {
      console.info(diagnosticHeader("server"));
      started = true;
    }
    diagnosticConsole(record);
  };
}
export type ActivityEnv = {
  Bindings: HttpBindings | Http2Bindings;
  Variables: { finish: FinishActivity };
};

function requestAction({ req }: Context): Activity {
  switch (`${req.method} ${req.path}`) {
    case "GET /api/auth":
      return "status";
    case "PUT /api/auth":
      return "signIn";
    case "DELETE /api/auth":
      return "signOut";
    case "POST /api/auth/github/start":
      return "startGitHubSignIn";
    case "POST /api/auth/github/check":
      return "checkGitHubSignIn";
    case "DELETE /api/auth/github":
      return "cancelGitHubSignIn";
    case "GET /api/preferences":
      return "getPreferences";
    case "PUT /api/preferences":
      return "updatePreferences";
    case "PUT /api/review-concurrency":
      return "setReviewConcurrency";
    case "GET /api/review-models":
      return "listReviewModels";
    case "POST /api/connection":
      return "testConnection";
    case "POST /api/repositories":
      return "connectRepository";
    case "DELETE /api/repositories":
      return "removeRepository";
    case "GET /api/repositories":
      if (req.query("file") !== undefined) return "getFileChange";
      if (req.query("view") === "status") return "getOpenPull";
      return req.query("pull") !== undefined
        ? "getPullDetails"
        : "listPullRequests";
    case "POST /api/repositories/summary":
      if (req.query("file") !== undefined) return "reviewFile";
      return req.query("commit") !== undefined
        ? "reviewCommit"
        : req.query("resumeDescription") !== undefined
          ? "checkDescription"
          : "summarisePull";
    case "POST /api/repositories/chat":
      return "reviewChat";
    default:
      return "unknownRequest";
  }
}

const rendererPath = "/api/diagnostics/renderer";
async function workspaceConsent(c: Context, sessions: Sessions) {
  const key = await getSignedCookie(
    c,
    sessions.preferenceSigningKey,
    "workspace",
  );
  return key ? sessions.preferences(key).diagnosticsEnabled : undefined;
}

export function registerRendererDiagnostics(
  app: ServerApp,
  sessions: Sessions,
  write: LogSink,
) {
  app.post(rendererPath, async (c) => {
    const enabled = await workspaceConsent(c, sessions);
    if (!enabled?.()) return c.body(null, 403);
    if (!isJsonRequest(c)) return c.body(null, 415);
    let batch: unknown;
    try {
      batch = await c.req.json();
    } catch {
      return c.body(null, 400);
    }
    if (
      !Array.isArray(batch) ||
      batch.length > 64 ||
      !batch.every(isRendererRecord)
    )
      return c.body(null, 400);
    if (!enabled()) return c.body(null, 403);
    for (const record of batch) write(record);
    return c.body(null, 204);
  });
}

export function logRequests(
  sessions: Sessions,
  write: LogSink,
): MiddlewareHandler<ActivityEnv> {
  return async (c, next) => {
    if (c.req.path === rendererPath) return next();
    const enabled = await workspaceConsent(c, sessions);
    await consent.run(
      enabled?.()
        ? (record) => {
            if (enabled()) write(record);
          }
        : undefined,
      () => withHostDiagnostics(() => logRequest(c, next)),
    );
  };
}

const logRequest: MiddlewareHandler<ActivityEnv> = async (c, next) => {
  const terminal = AsyncLocalStorage.bind(
    hostFinish(serverActivity(requestAction(c))),
  );
  const outgoing = c.env?.outgoing;
  let delivered: (() => void) | undefined;
  // The adapter can still fail after fetch returns or the last SSE event is queued.
  const finish: FinishActivity = (outcome, status, cause) => {
    if (outcome === "completed" && outgoing && !outgoing.writableFinished)
      delivered = () => terminal(outcome, status);
    else terminal(outcome, status, cause);
  };
  outgoing?.once("finish", () => delivered?.());
  outgoing?.once("hodges:response-error", (cancelled: boolean) =>
    terminal(
      cancelled ? "cancelled" : "failed",
      outgoing.headersSent ? outgoing.statusCode : cancelled ? undefined : 500,
    ),
  );
  outgoing?.once("close", () => {
    if (!outgoing.writableFinished) terminal("cancelled");
  });
  c.set("finish", finish);
  await next();
  // The SSE callback owns the outcome, not the initial response headers.
  if (c.res.headers.get("Content-Type")?.startsWith("text/event-stream"))
    return;
  const status = c.res.status;
  finish(
    c.req.raw.signal.aborted
      ? "cancelled"
      : status === 401 || status === 403
        ? "denied"
        : status >= 400
          ? "failed"
          : "completed",
    status,
    c.error,
  );
};

export function activityStream(
  c: Context<ActivityEnv>,
  run: Parameters<typeof streamSSE>[1],
) {
  const finish = c.var.finish;
  return streamSSE(c, async (stream) => {
    stream.onAbort(() => finish("cancelled"));
    try {
      await run(stream);
      finish(
        stream.aborted || c.req.raw.signal.aborted ? "cancelled" : "completed",
      );
    } catch (error) {
      // Do not hand a private exception to Hono's default stream error logger.
      finish(failureOutcome(error, c.req.raw.signal), undefined, error);
      if (!stream.aborted)
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify("The stream was interrupted."),
        });
    }
  });
}
