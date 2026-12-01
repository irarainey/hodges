import {
  type Activity,
  activityLog,
  type FinishActivity,
  failureOutcome,
} from "@workspace/core/activity-log";
import type { Context, MiddlewareHandler } from "hono";
import { streamSSE } from "hono/streaming";

export const serverActivity = activityLog("server");
export type ActivityEnv = { Variables: { finish: FinishActivity } };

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

export const logRequest: MiddlewareHandler<ActivityEnv> = async (c, next) => {
  const finish = serverActivity(requestAction(c));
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
