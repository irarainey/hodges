import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpApiClient } from "../../../web/src/api/http";
import { app, login } from "../fixtures/account";

describe("session boundaries", () => {
  afterEach(() => vi.restoreAllMocks());
  it("streams only for the signed-in session and revokes it at sign-out", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ login: "test-reviewer" }),
    );
    const api = app();
    const result = await api.request("/api/auth", login);
    const cookie = result.headers.get("Set-Cookie")?.split(";")[0] ?? "";
    expect(result.status).toBe(204);
    expect(result.headers.get("Set-Cookie")).toMatch(/HttpOnly/i);
    const headers = { Cookie: cookie };
    expect(
      await (await api.request("/api/auth", { headers })).json(),
    ).toMatchObject({
      mode: "github",
    });
    expect(
      (await api.request("/api/connection", { method: "POST" })).status,
    ).toBe(401);
    const stream = await api.request("/api/connection", {
      method: "POST",
      headers: { ...headers, "Accept-Encoding": "gzip" },
    });
    expect(stream.headers.has("Content-Encoding")).toBe(false);
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    expect(await stream.text()).toContain(
      'event: text\ndata: "first\\nsecond"\n\nevent: text\ndata: "!"\n\nevent: done',
    );
    await api.request("/api/auth", { method: "DELETE", headers });
    expect(await (await api.request("/api/auth", { headers })).json()).toEqual({
      mode: "signed-out",
    });
  });
  it("rejects cross-origin mutations and non-allowlisted hosted endpoints", async () => {
    const api = app();
    expect(
      (
        await api.request("/api/auth", {
          ...login,
          headers: { ...login.headers, Origin: "https://elsewhere.example" },
        })
      ).status,
    ).toBe(403);
    const client = new HttpApiClient(async (path, init) =>
      api.request(String(path), init),
    );
    await expect(
      client.signIn({
        mode: "byok",
        provider: "openai",
        baseUrl: "http://localhost:1234",
        model: "test",
        apiKey: "fake",
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("ask your administrator to enable it"),
    });
  });
});
