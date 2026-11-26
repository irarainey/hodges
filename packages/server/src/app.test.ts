import type { AnalysisEngine } from "@workspace/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as constants from "../../core/src/constants";
import { createApp } from "./app";

const engine: Pick<AnalysisEngine, "testConnection"> = {
  async testConnection(_, emit) {
    emit("first\nsecond");
    emit("!");
  },
};
const app = () => createApp(engine, { byokUrls: [] });
const login = {
  method: "PUT",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ mode: "github", token: "fake-test-secret" }),
};

describe("GitHub device sign-in", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each([
    [undefined, "bundled-client"],
    ["override-client", "override-client"],
  ])(
    "uses client %s and keeps credentials out of the browser",
    async (override, expected) => {
      vi.useFakeTimers();
      vi.spyOn(constants, "githubClientId", "get").mockReturnValue(
        "bundled-client",
      );
      vi.stubEnv("GITHUB_CLIENT_ID", override);
      const github = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          Response.json({
            device_code: "private-device-code",
            user_code: "TEST-CODE",
            interval: 5,
            expires_in: 900,
          }),
        )
        .mockResolvedValueOnce(
          Response.json({ error: "authorization_pending" }),
        )
        .mockResolvedValueOnce(Response.json({ access_token: "test-token" }));
      const api = app();
      const start = await api.request("/api/auth/github/start", {
        method: "POST",
      });
      expect(await start.json()).toEqual({
        userCode: "TEST-CODE",
        intervalSeconds: 5,
      });
      expect(github.mock.calls[0]?.[1]?.body?.toString()).toBe(
        `client_id=${expected}`,
      );
      const headers = {
        Cookie: start.headers.get("Set-Cookie")?.split(";")[0] ?? "",
      };
      const check = () =>
        api.request("/api/auth/github/check", { method: "POST", headers });
      const status = async () =>
        (await api.request("/api/auth", { headers })).json();
      expect(
        (await api.request("/api/auth/github/check", { method: "POST" }))
          .status,
      ).toBe(409);
      expect(await (await check()).json()).toBe(false);
      expect(github).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(5_000);
      expect(await (await check()).json()).toBe(false);
      expect(await status()).toEqual({ mode: "signed-out" });
      vi.advanceTimersByTime(5_000);
      expect(await (await check()).json()).toBe(true);
      expect(await status()).toEqual({ mode: "github" });
    },
  );

  it("explains missing host configuration without starting a session", async () => {
    vi.spyOn(constants, "githubClientId", "get").mockReturnValue("");
    vi.stubEnv("GITHUB_CLIENT_ID", "");
    const result = await app().request("/api/auth/github/start", {
      method: "POST",
    });
    expect(result.ok).toBe(false);
    expect(await result.text()).toContain("GITHUB_CLIENT_ID");
    expect(result.headers.has("Set-Cookie")).toBe(false);
  });
});

describe("session boundaries", () => {
  it("streams only for the signed-in session and revokes it at sign-out", async () => {
    const api = app();
    const result = await api.request("/api/auth", login);
    const cookie = result.headers.get("Set-Cookie")?.split(";")[0] ?? "";
    expect(result.status).toBe(204);
    expect(result.headers.get("Set-Cookie")).toMatch(/HttpOnly/i);
    const headers = { Cookie: cookie };
    expect(await (await api.request("/api/auth", { headers })).json()).toEqual({
      mode: "github",
    });
    expect(
      (await api.request("/api/connection", { method: "POST" })).status,
    ).toBe(401);
    const stream = await api.request("/api/connection", {
      method: "POST",
      headers,
    });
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
    expect(
      (
        await api.request("/api/auth", {
          ...login,
          body: JSON.stringify({
            mode: "byok",
            provider: "openai",
            baseUrl: "http://localhost:1234",
            model: "test",
            apiKey: "fake",
          }),
        })
      ).status,
    ).toBe(400);
  });
});
