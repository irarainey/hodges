import {
  generatePullDraft,
  getBranchHead,
  getBranchTarget,
  listBranches,
  openBranchComparison,
  repositoryBranchTarget,
  reviewBranch,
  reviewBranchFile,
} from "@workspace/core/branches";
import type { ReviewProgress } from "@workspace/core/contracts";
import { noteHostFailure } from "@workspace/core/host-diagnostics";
import { parseRepository, RepositoryError } from "@workspace/core/repositories";
import type { Context } from "hono";
import type { ServerApp, ServerEngine } from "../app/app";
import { compressibleJson } from "../http/json";
import { type ActivityEnv, serverActivity } from "../observability/activity";
import type {
  ReviewGuidance,
  WorkspacePreferencesFor,
} from "../preferences/routes";
import type { ReviewJobs } from "../review/jobs";
import type { CurrentSession } from "../sessions/cookies";
import { readRepositoryResponse, repositoryFailure } from "./read-response";

export function registerBranchRoutes(
  app: ServerApp,
  engine: ServerEngine,
  currentSession: CurrentSession,
  reviewGuidance: ReviewGuidance,
  workspacePreferencesFor: WorkspacePreferencesFor,
  { reviewBusy, reviewJob }: ReviewJobs,
) {
  async function handle(
    c: Context<ActivityEnv>,
    action:
      | "list"
      | "head"
      | "target"
      | "compare"
      | "review"
      | "file"
      | "draft",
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
      const targetBranch = repositoryBranchTarget(
        await workspacePreferencesFor(c),
        url,
      );
      if (action === "target") {
        const target = await getBranchTarget(
          grant,
          credentials,
          signal,
          targetBranch,
        );
        signal.throwIfAborted();
        return c.json(target);
      }
      if (action === "head") {
        const head = await getBranchHead(
          grant,
          credentials,
          branch,
          signal,
          targetBranch,
          session.reviews.sourceStore,
        );
        signal.throwIfAborted();
        return c.json(head);
      }
      if (action === "list") {
        const page = await listBranches(
          grant,
          credentials,
          c.req.query("cursor") ?? Number(c.req.query("page")),
          signal,
          targetBranch,
        );
        signal.throwIfAborted();
        return compressibleJson(c, page);
      }
      const profile = {
        targetBranch,
        chats: engine.answerReview ? session.chats : undefined,
        model: c.req.query("model"),
        length: c.req.query("length"),
        store: session.reviews.sourceStore,
        guidance: await reviewGuidance(c, grant.url),
      };
      signal.throwIfAborted();
      if (action === "compare") {
        const comparison = await openBranchComparison(
          grant,
          credentials,
          branch,
          signal,
          profile,
        );
        signal.throwIfAborted();
        return compressibleJson(c, comparison);
      }
      if (reviewBusy(session))
        return c.json(
          { error: "All review slots are busy. Try again shortly." },
          409,
        );
      const common = {
        ...profile,
        activity: serverActivity,
        grant,
        credentials,
        branch,
        revision: c.req.query("revision"),
        slots: session.slots,
      };
      if (action === "draft") {
        const draft = await reviewJob(session, () =>
          generatePullDraft(engine, { ...common, signal }),
        );
        signal.throwIfAborted();
        return c.json(draft);
      }
      const overviewOnly =
        action === "review" ? c.req.query("overviewOnly") : undefined;
      if (overviewOnly !== undefined && overviewOnly !== "true")
        throw new RepositoryError("Invalid overview-only review request.");
      return await readRepositoryResponse(
        c,
        signal,
        session.lifetime.signal,
        (lifetime, progress?: (event: ReviewProgress) => Promise<void>) =>
          reviewJob(session, async () => {
            const request = { ...common, signal: lifetime, progress };
            if (action === "file")
              return reviewBranchFile(engine, {
                ...request,
                path: c.req.query("path"),
              });
            return reviewBranch(engine, {
              ...request,
              checkpoints: session.reviews.checkpoints,
              overviewOnly: overviewOnly === "true" ? true : undefined,
            });
          }),
        "progress",
      );
    } catch (error) {
      noteHostFailure(error);
      const failure = repositoryFailure(error, session.lifetime.signal);
      if (failure) return c.json(failure.body, failure.status);
      throw error;
    }
  }
  app.get("/api/repositories/branches", (c) => handle(c, "list"));
  app.get("/api/repositories/branches/head", (c) => handle(c, "head"));
  app.get("/api/repositories/branches/target", (c) => handle(c, "target"));
  app.get("/api/repositories/branches/comparison", (c) => handle(c, "compare"));
  app.post("/api/repositories/branches/draft", (c) => handle(c, "draft"));
  app.post("/api/repositories/branches/review", (c) => handle(c, "review"));
  app.post("/api/repositories/branches/review-file", (c) => handle(c, "file"));
}
