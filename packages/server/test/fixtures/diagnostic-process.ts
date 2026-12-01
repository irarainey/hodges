import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "../../src/app/app";

const unexpected = async (): Promise<never> => {
  throw new Error("Unexpected model operation");
};
const app = createApp(
  {
    testConnection: unexpected,
    listReviewModels: unexpected,
    summariseFile: unexpected,
    summarisePull: unexpected,
  },
  { byokUrls: [] },
);
const NativeResponse = Response;
const brokenStream = () =>
  new ReadableStream({
    pull(controller) {
      controller.error(new Error("private-exception: Bearer private-token"));
    },
  });
app.post("/api/before-headers", () => new NativeResponse(brokenStream()));
app.post("/api/after-headers", (c) => c.body(brokenStream()));
app.use("*", serveStatic({ root: "private-missing-asset-root" }));
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
try {
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const workspace = await fetch(`${origin}/api/preferences`);
  const cookie = workspace.headers.getSetCookie()[0].split(";")[0];
  if (process.env.PROBE_LOGGING === "on") {
    const saved = await fetch(`${origin}/api/preferences`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ changes: { diagnosticLogging: true } }),
    });
    assert.equal(saved.status, 200);
  }
  const status = await fetch(`${origin}/api/auth`, {
    headers: { Cookie: cookie },
  });
  assert.equal(status.status, 200);
  await status.text();
  const post = (path: string) =>
    fetch(`${origin}/api/${path}?path=private-file`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
  const broken = await post("before-headers");
  assert.equal(broken.status, 500);
  assert.equal(await broken.text(), "Internal Server Error");
  await assert.rejects(async () => (await post("after-headers")).text());
  assert.equal((await fetch(`${origin}/private-absent`)).status, 404);
} finally {
  await new Promise<void>((done) => server.close(() => done()));
}
