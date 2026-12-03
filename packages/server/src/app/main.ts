import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { CopilotService } from "@workspace/core/copilot";
import { serverActivity } from "../observability/activity";
import { Sessions } from "../sessions/sessions";
import { createApp } from "./app";

function start() {
  process.on("uncaughtExceptionMonitor", (error) =>
    serverActivity("application")("failed", undefined, error),
  );
  const sessions = Sessions.open(
    process.env.HODGES_DATA_DIR || join(homedir(), ".hodges", "server"),
  );
  const sweep = setInterval(() => sessions.prune(), 60_000).unref();
  const app = createApp(
    new CopilotService({ activity: serverActivity }),
    {
      origin: process.env.PUBLIC_ORIGIN,
      byokUrls: [
        "https://api.openai.com/v1",
        "https://api.anthropic.com",
        ...(process.env.BYOK_BASE_URLS ?? "")
          .split(",")
          .filter(Boolean)
          .map((s) => new URL(s.trim()).href.replace(/\/$/, "")),
      ],
    },
    sessions,
  );
  const root = fileURLToPath(new URL("../../../web/dist/", import.meta.url));
  app.use("*", serveStatic({ root }));
  const server = serve({
    fetch: app.fetch,
    hostname: process.env.HOST ?? "127.0.0.1",
    port: Number(process.env.PORT ?? 3000),
  });
  server.on("error", () => {
    process.exitCode = 1;
    shutdown();
  });
  function shutdown() {
    process.off("SIGTERM", shutdown);
    process.off("SIGINT", shutdown);
    clearInterval(sweep);
    server.close(() => {
      sessions.close();
    });
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

try {
  start();
} catch {
  // There is no opted-in browser workspace during startup.
  process.exitCode = 1;
}
