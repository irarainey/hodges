import { gunzipSync } from "node:zlib";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { compressibleJson } from "../../src/http/json";

function app(value: string, headers?: Record<string, string>) {
  const api = new Hono();
  api.get("/", (c) => {
    for (const [name, v] of Object.entries(headers ?? {})) c.header(name, v);
    return compressibleJson(c, value);
  });
  return api;
}

const large = "é".repeat(700);
it.each([
  ["GZIP", "gzip", 200],
  ["br, *;q=0.5", "gzip", 200],
  ["*;q=0, gzip;q=0.2", "gzip", 200],
  ["gzip;q=0, *", null, 200],
  ["gzip;q=0.2, identity;q=0.9", null, 200],
  ["br", null, 200],
  ["", null, 200],
  ["*;q=0", null, 406],
  ["gzip;q=0, identity;q=0", null, 406],
] as const)(
  "negotiates %j on a sizable UTF-8 response",
  async (accept, coding, status) => {
    const response = await app(large, { Vary: "Origin" }).request("/", {
      headers: { "Accept-Encoding": accept },
    });
    expect(response.status).toBe(status);
    expect(response.headers.get("Vary")).toBe("Origin, Accept-Encoding");
    expect(response.headers.get("Content-Encoding")).toBe(coding);
    if (coding)
      expect(
        JSON.parse(gunzipSync(await response.arrayBuffer()).toString()),
      ).toBe(large);
    else if (status === 200) expect(await response.json()).toBe(large);
    else expect(await response.text()).toBe("");
  },
);

it("skips tiny or oversized bodies, existing encodings and no-transform responses", async () => {
  const gzip = { headers: { "Accept-Encoding": "gzip" } };
  for (const api of [
    app("small"),
    app("x".repeat(8 * 1024 * 1024)),
    app(large, { "Cache-Control": "no-store, no-transform" }),
  ]) {
    expect((await api.request("/", gzip)).headers.has("Content-Encoding")).toBe(
      false,
    );
  }
  expect(
    (
      await app(large, { "Content-Encoding": "br" }).request("/", gzip)
    ).headers.get("Content-Encoding"),
  ).toBe("br");
});
