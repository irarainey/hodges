import type { AnalysisEngine } from "@workspace/core/contracts";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { registerAccountRoutes } from "../account/routes";
import { registerModelRoutes } from "../models/routes";
import {
  type ActivityEnv,
  logRequests,
  registerRendererDiagnostics,
  serverDiagnosticOutput,
} from "../observability/activity";
import { registerPreferenceRoutes } from "../preferences/routes";
import { registerBranchRoutes } from "../repository/branches";
import { registerRepositoryRoutes } from "../repository/routes";
import { registerChatRoute } from "../review/chat";
import { createReviewJobs } from "../review/jobs";
import { registerSummaryRoute } from "../review/summary";
import { createSessionCookies } from "../sessions/cookies";
import { Sessions } from "../sessions/sessions";

export type ServerApp = Hono<ActivityEnv>;
export type ServerEngine = Pick<
  AnalysisEngine,
  "testConnection" | "summarisePull" | "summariseFile" | "listReviewModels"
> &
  Partial<
    Pick<
      AnalysisEngine,
      | "answerReview"
      | "titleConversation"
      | "titlePull"
      | "checkDescription"
      | "combineFileSummaries"
      | "combineOverviewGroup"
    >
  >;
export type ServerOptions = { origin?: string; byokUrls: string[] };

export function createApp(
  engine: ServerEngine,
  options: ServerOptions,
  sessions = new Sessions(),
) {
  const app = new Hono<ActivityEnv>();
  // Hono's default handler logs the raw exception and stack.
  app.onError((error, c) =>
    error instanceof HTTPException
      ? error.getResponse()
      : c.text("Internal Server Error", 500),
  );
  const diagnostics = serverDiagnosticOutput();
  app.use("/api/*", logRequests(sessions, diagnostics));
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (c.req.method !== "GET") {
      const origin = c.req.header("Origin");
      if (
        (origin && origin !== (options.origin ?? new URL(c.req.url).origin)) ||
        c.req.header("Sec-Fetch-Site") === "cross-site"
      )
        return c.text("Origin not allowed", 403);
    }
    await next();
  });
  app.use("/api/auth", bodyLimit({ maxSize: 32000 }));
  app.use("/api/repositories", bodyLimit({ maxSize: 16000 }));
  app.use("/api/repositories/chat", bodyLimit({ maxSize: 32 * 1024 }));
  app.use("/api/repositories/branches/review", bodyLimit({ maxSize: 0 }));
  app.use("/api/repositories/branches/title", bodyLimit({ maxSize: 0 }));
  app.use("/api/repositories/branches/review-file", bodyLimit({ maxSize: 0 }));
  app.use("/api/preferences", bodyLimit({ maxSize: 1024 * 1024 }));
  app.use("/api/diagnostics/renderer", bodyLimit({ maxSize: 16 * 1024 }));
  registerRendererDiagnostics(app, sessions, diagnostics);
  const cookies = createSessionCookies(sessions, options);
  const { currentSession } = cookies;
  const { reviewGuidance, workspacePreferencesFor } = registerPreferenceRoutes(
    app,
    sessions,
    currentSession,
    options,
  );
  const jobs = createReviewJobs();
  registerModelRoutes(app, engine, currentSession);
  registerRepositoryRoutes(
    app,
    engine,
    currentSession,
    reviewGuidance,
    workspacePreferencesFor,
  );
  registerBranchRoutes(
    app,
    engine,
    currentSession,
    reviewGuidance,
    workspacePreferencesFor,
    jobs,
  );
  registerChatRoute(
    app,
    engine,
    currentSession,
    reviewGuidance,
    workspacePreferencesFor,
    jobs,
  );
  registerSummaryRoute(app, engine, currentSession, reviewGuidance, jobs);
  registerAccountRoutes(app, cookies);
  return app;
}
