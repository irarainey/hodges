import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { CopilotService } from "@workspace/core/copilot";
import { createApp } from "./app";
import { Sessions } from "./sessions";

const sessions = Sessions.open(
  process.env.HODGES_DATA_DIR || join(homedir(), ".hodges", "server"),
);
const sweep = setInterval(() => sessions.prune(), 60_000).unref();
const app = createApp(
  new CopilotService(),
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
const root = fileURLToPath(new URL("../../web/dist/", import.meta.url));
app.use("*", serveStatic({ root }));
const server = serve({
  fetch: app.fetch,
  hostname: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
});
function shutdown() {
  process.off("SIGTERM", shutdown);
  process.off("SIGINT", shutdown);
  clearInterval(sweep);
  server.close(() => sessions.close());
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
