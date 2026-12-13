import {
  getBranchComparison,
  listBranches,
  reviewBranch,
} from "@workspace/core/branches";
import type {
  BranchComparison,
  BranchPage,
  BranchReview,
} from "@workspace/core/contracts";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import { ReviewError } from "@workspace/core/pull-report";
import { parseRepository } from "@workspace/core/repositories";
import type { Context } from "hono";
import type { ServerApp, ServerEngine } from "../app/app";
import { compressibleJson } from "../http/json";
import type { ActivityEnv } from "../observability/activity";
import type { ReviewGuidance } from "../preferences/routes";
import type { ReviewJobs } from "../review/jobs";
import type { CurrentSession } from "../sessions/cookies";
import { repositoryFailure } from "./read-response";

export function registerBranchRoutes(
  app: ServerApp,
  engine: ServerEngine,
  currentSession: CurrentSession,
  reviewGuidance: ReviewGuidance,
  { reviewBusy, reviewJob }: ReviewJobs,
) {
  async function handle(
    c: Context<ActivityEnv>,
    action: "list" | "compare" | "review",
  ) {
    const session = currentSession(c);
    const credentials = await session?.read();
    if (!session || !credentials)
      return c.json(
        { error: "Sign in to access repositories.", reconnect: true },
        401,
      );
    try {
      const { url } = parseRepository(c.req.query("url"));
      const grant = session.grant(url);
      if (!grant)
        return c.json(
          { error: "Reconnect this repository in Setup.", reconnect: true },
          403,
        );
      const signal = AbortSignal.any([
        session.sources.signal(url, session.lifetime.signal),
        c.req.raw.signal,
      ]);
      signal.throwIfAborted();
      const branch = c.req.query("branch");
      let result: BranchPage | BranchComparison | BranchReview;
      if (action === "list") {
        result = await listBranches(
          grant,
          credentials,
          Number(c.req.query("page")),
          signal,
        );
      } else if (action === "compare") {
        result = await getBranchComparison(grant, credentials, branch, signal);
      } else {
        if (reviewBusy(session))
          return c.json(
            { error: "All review slots are busy. Try again shortly." },
            409,
          );
        result = await reviewJob(session, async () => {
          const guidance = await reviewGuidance(c);
          signal.throwIfAborted();
          return reviewBranch(engine, {
            grant,
            credentials,
            branch,
            revision: c.req.query("revision"),
            signal,
            slots: session.slots,
            guidance,
            model: c.req.query("model"),
            length: c.req.query("length"),
          });
        });
      }
      signal.throwIfAborted();
      return compressibleJson(c, result);
    } catch (error) {
      noteHostFailure(error);
      const failure = repositoryFailure(error, session.lifetime.signal);
      if (failure) return c.json(failure.body, failure.status);
      if (error instanceof ReviewError)
        return c.json({ error: error.message }, 502);
      throw error;
    }
  }
  app.get("/api/repositories/branches", (c) => handle(c, "list"));
  app.get("/api/repositories/branches/comparison", (c) => handle(c, "compare"));
  app.post("/api/repositories/branches/review", (c) => handle(c, "review"));
}
