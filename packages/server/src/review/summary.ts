import { failureOutcome } from "@workspace/core/activity-log";
import type { ReviewProgress } from "@workspace/core/contracts";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import { ReviewError } from "@workspace/core/pull-report";
import {
  parseRepository,
  RepositoryError,
  reviewRequestTimeout,
  StaleFileDiffError,
  validatePullNumber,
  validateReviewLength,
  validateReviewModelProfile,
} from "@workspace/core/repositories";
import { validatedConcurrency } from "@workspace/core/review-scheduler";
import { summariseSelection } from "@workspace/core/review-selection";
import type { ServerApp, ServerEngine } from "../app/app";
import { compressibleJson } from "../http/json";
import { activityStream, serverActivity } from "../observability/activity";
import type { ReviewGuidance } from "../preferences/routes";
import type { CurrentSession } from "../sessions/cookies";
import type { ReviewJobs } from "./jobs";

export function registerSummaryRoute(
  app: ServerApp,
  engine: ServerEngine,
  currentSession: CurrentSession,
  reviewGuidance: ReviewGuidance,
  { reviewBusy, reviewJob }: ReviewJobs,
) {
  app.post("/api/repositories/summary", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json({ error: "Sign in to review a pull request." }, 401);
    if (reviewBusy(session))
      return c.json(
        {
          error: "All review slots are busy. Try again shortly.",
        },
        409,
      );
    function failure(error: unknown) {
      if (session?.lifetime.signal.aborted)
        return {
          message: "Your session ended. Sign in again.",
          status: 401 as const,
        };
      if (error instanceof StaleFileDiffError)
        return { message: error.message, status: 412 as const };
      if (error instanceof RepositoryError)
        return { message: error.message, status: 400 as const };
      return {
        message:
          error instanceof ReviewError
            ? error.message
            : "Could not generate the review. Retry or check your account connection.",
        status: 502 as const,
      };
    }
    try {
      const { url } = parseRepository(c.req.query("url"));
      const number = validatePullNumber(Number(c.req.query("pull")));
      const grant = session.grant(url);
      if (!grant)
        return c.json({ error: "Reconnect this repository in Setup." }, 403);
      const path = c.req.query("file");
      const rawLimit = c.req.query("concurrency");
      const concurrency =
        rawLimit === undefined
          ? undefined
          : validatedConcurrency(Number(rawLimit));
      const model = validateReviewModelProfile(c.req.query("model"));
      const length = validateReviewLength(c.req.query("length"));
      const snapshot = c.req.query("snapshot");
      const overviewOnly = c.req.query("overviewOnly");
      if (overviewOnly !== undefined && overviewOnly !== "true")
        throw new RepositoryError("Invalid overview-only review request.");
      const guidance = await reviewGuidance(c);
      const disconnect = new AbortController();
      const signal = AbortSignal.any([
        session.sources.signal(url, session.lifetime.signal),
        c.req.raw.signal,
        disconnect.signal,
        AbortSignal.timeout(reviewRequestTimeout(model, path !== undefined)),
      ]);
      const run = (progress?: (event: ReviewProgress) => Promise<void>) =>
        reviewJob(session, async () => {
          const report = await summariseSelection(engine, {
            grant,
            credentials,
            number,
            signal,
            selection:
              path === undefined
                ? undefined
                : { path, fingerprint: c.req.query("fingerprint") },
            commit: c.req.query("commit"),
            cache: session.reviews,
            chats: engine.answerReview ? session.chats : undefined,
            guidance,
            model,
            length,
            execution: {
              activity: serverActivity,
              progress,
              prepared: session.prepared,
              snapshot,
              fresh: c.req.query("fresh") === "true",
              overviewOnly: overviewOnly === "true" ? true : undefined,
              resumeDescription: c.req.query("resumeDescription"),
              concurrency,
              slots: session.slots,
            },
          });
          signal.throwIfAborted();
          return report;
        });
      c.header("Vary", "Accept", { append: true });
      if (c.req.header("Accept") === "text/event-stream")
        return activityStream(c, async (stream) => {
          stream.onAbort(() => disconnect.abort());
          try {
            const result = await run((event) =>
              stream.writeSSE({
                event: "progress",
                data: JSON.stringify(event),
              }),
            );
            await stream.writeSSE({
              event: "done",
              data: JSON.stringify(result),
            });
          } catch (error) {
            c.var.finish(failureOutcome(error, signal), undefined, error);
            if (!stream.aborted) {
              const { message, status } = failure(error);
              await stream.writeSSE({
                event: "error",
                data: JSON.stringify(
                  status === 412
                    ? { staleFileDiff: true, error: message }
                    : message,
                ),
              });
            }
          }
        });
      return compressibleJson(c, await run());
    } catch (error) {
      const { message, status } = failure(error);
      noteHostFailure(error);
      return c.json({ error: message }, status);
    }
  });
}
