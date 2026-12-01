import { once } from "node:events";
import { createServer, type IncomingMessage, request } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";
import { getRequestListener } from "@hono/node-server";
import type { ReviewProgress } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { HttpApiClient } from "../../../web/src/api/http";
import {
  fileReport,
  fixture,
  gate,
  repo,
  signal,
} from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it("sends smaller, decodable repository JSON over HTTP without delaying the first review event", async () => {
  const fetchHttp = globalThis.fetch;
  const resume = gate();
  const f = fixture(40, 6000, async () => {
    await resume.promise;
    return fileReport;
  });
  const server = createServer(
    getRequestListener(f.app.fetch, { overrideGlobalObjects: false }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const query = new URLSearchParams({ url: repo, pull: "1" });
  async function wire(path: string, method = "GET") {
    const req = request(origin + path, {
      method,
      headers: { Cookie: f.cookie, "Accept-Encoding": "gzip" },
    });
    const incoming = once(req, "response");
    req.end();
    const [res] = (await incoming) as [IncomingMessage];
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["content-encoding"]).toBe("gzip");
    expect(res.headers.vary).toContain("Accept-Encoding");
    if (method === "POST")
      expect(res.headers.vary?.split(", ")).toContain("Accept");
    const encoded = await buffer(res);
    const decoded = gunzipSync(encoded);
    expect(encoded.length).toBeLessThan(decoded.length);
    return JSON.parse(decoded.toString());
  }
  let streamEncoding: string | null | undefined;
  const browser = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", f.cookie);
    const response = await fetchHttp(origin + path, { ...init, headers });
    if (headers.get("Accept") === "text/event-stream")
      streamEncoding = response.headers.get("Content-Encoding");
    return response;
  });
  try {
    const detail = await wire(`/api/repositories?${query}`);
    expect(detail.files.items).toHaveLength(40);
    const change = await wire(`/api/repositories?${query}&file=f0.ts`);
    expect(await browser.getFileChange(repo, 1, "f0.ts", signal())).toEqual(
      change,
    );
    const events: ReviewProgress[] = [];
    const review = browser.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      {},
      (e) => events.push(e),
    );
    try {
      await vi.waitFor(() => expect(events[0]?.kind).toBe("files-listed"));
      expect(streamEncoding).toBeNull();
      expect(f.summarisePull).not.toHaveBeenCalled();
    } finally {
      resume.resolve();
      await review;
    }
    const summary = await wire(`/api/repositories/summary?${query}`, "POST");
    expect(summary.coverage.reviewed).toBe(40);
    expect(summary.fileReviews).toHaveLength(40);
  } finally {
    resume.resolve();
    await server[Symbol.asyncDispose]();
  }
});
