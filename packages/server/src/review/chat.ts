import { failureOutcome } from "@workspace/core/activity-log";
import { repositoryBranchTarget } from "@workspace/core/branches";
import type { ChatDelta } from "@workspace/core/contracts";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import { ReviewError } from "@workspace/core/pull-report";
import {
  chatRequestTimeoutMs,
  modelRequestDeadline,
  parseRepository,
} from "@workspace/core/repositories";
import { reviewChatTarget } from "@workspace/core/review-chat";
import type { ServerApp, ServerEngine } from "../app/app";
import { compressibleJson, isJsonRequest } from "../http/json";
import { activityStream, serverActivity } from "../observability/activity";
import type {
  ReviewGuidance,
  WorkspacePreferencesFor,
} from "../preferences/routes";
import { repositoryFailure } from "../repository/read-response";
import type { CurrentSession } from "../sessions/cookies";
import type { ReviewJobs } from "./jobs";

export function registerChatRoute(
  app: ServerApp,
  engine: ServerEngine,
  currentSession: CurrentSession,
  reviewGuidance: ReviewGuidance,
  workspacePreferencesFor: WorkspacePreferencesFor,
  { reviewBusy, reviewJob }: ReviewJobs,
) {
  app.post("/api/repositories/chat", async (c) => {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json(
        { error: "Sign in to open review chat.", reconnect: true },
        401,
      );
    if (!isJsonRequest(c)) return c.text("Expected JSON", 415);
    const failure = (error: unknown) =>
      repositoryFailure(error, session.lifetime.signal) ?? {
        body: {
          error:
            "Could not load review chat. Check your connection and try again.",
        },
        status: 502 as const,
      };
    try {
      const { url } = parseRepository(c.req.query("url"));
      const pull = c.req.query("pull");
      const target = reviewChatTarget(
        pull === undefined ? undefined : Number(pull),
        c.req.query("branch"),
      );
      const grant = session.grant(url);
      if (!grant)
        return c.json(
          { error: "Reconnect this repository in Setup.", reconnect: true },
          403,
        );
      const lifetime = session.sources.signal(url, session.lifetime.signal);
      let input: unknown;
      try {
        input = await c.req.json();
      } catch (error) {
        noteHostFailure(error);
        return c.json({ error: "Invalid review chat request." }, 400);
      }
      lifetime.throwIfAborted();
      const disconnect = new AbortController();
      const action =
        input && typeof input === "object" && "action" in input && input.action;
      const ask = action === "ask";
      const signal = modelRequestDeadline(
        ask ? chatRequestTimeoutMs : 90_000,
      ).signal(lifetime, c.req.raw.signal, disconnect.signal);
      if (ask && reviewBusy(session))
        return c.json(
          { error: "All review slots are busy. Try again shortly." },
          409,
        );
      const guidance = ask ? await reviewGuidance(c, grant.url) : undefined;
      const targetBranch =
        "branch" in target
          ? repositoryBranchTarget(await workspacePreferencesFor(c), url)
          : undefined;
      const run = (onText?: (delta: ChatDelta) => void) =>
        session.chats.request(
          engine,
          {
            grant,
            credentials,
            ...target,
            targetBranch,
            signal,
            slots: session.slots,
            guidance,
            activity: serverActivity,
            runTitleJob: async (work) => {
              if (reviewBusy(session))
                throw new ReviewError("No slot for a conversation title.");
              await reviewJob(session, () =>
                work(AbortSignal.any([lifetime, AbortSignal.timeout(90_000)])),
              );
            },
          },
          input,
          onText,
        );
      c.header("Vary", "Accept", { append: true });
      if (ask && c.req.header("Accept") === "text/event-stream")
        return activityStream(c, async (stream) => {
          stream.onAbort(() => disconnect.abort());
          let pending = Promise.resolve();
          try {
            const result = await reviewJob(session, () =>
              run((delta) => {
                pending = pending.then(async () => {
                  if (!signal.aborted)
                    await stream.writeSSE({
                      event: delta === null ? "retry" : "text",
                      data: JSON.stringify(delta),
                    });
                });
              }),
            );
            await pending;
            signal.throwIfAborted();
            await stream.writeSSE({
              event: "done",
              data: JSON.stringify(result),
            });
          } catch (error) {
            const { status, body } = failure(error);
            c.var.finish(failureOutcome(error, signal), status, error);
            await pending;
            if (!stream.aborted)
              await stream.writeSSE({
                event: "error",
                data: JSON.stringify({ status, ...body }),
              });
          }
        });
      const result = await (ask ? reviewJob(session, run) : run());
      signal.throwIfAborted();
      return compressibleJson(c, result);
    } catch (error) {
      const { status, body } = failure(error);
      noteHostFailure(error);
      return c.json(body, status);
    }
  });
}
