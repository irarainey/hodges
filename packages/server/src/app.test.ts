import type { AnalysisEngine } from "@workspace/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as constants from "../../core/src/constants";
import { HttpApiClient } from "../../web/src/api/http";
import { createApp } from "./app";

const engine: Pick<
  AnalysisEngine,
  "testConnection" | "summarisePull" | "summariseFile" | "listReviewModels"
> = {
  listReviewModels: vi.fn(),
  summariseFile: vi.fn(),
  summarisePull: vi.fn(),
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

it("discovers review models only for the signed-in session and redacts SDK errors", async () => {
  const api = app();
  expect((await api.request("/api/review-models")).status).toBe(401);
  const response = await api.request("/api/auth", login);
  const headers = {
    Cookie: response.headers.get("Set-Cookie")?.split(";")[0] ?? "",
    "Accept-Encoding": "gzip",
  };
  const models = [{ id: "test-model", name: "Test model" }];
  vi.mocked(engine.listReviewModels)
    .mockResolvedValueOnce(models)
    .mockRejectedValueOnce(new Error("private SDK error"));
  expect(
    await (await api.request("/api/review-models", { headers })).json(),
  ).toEqual(models);
  expect(engine.listReviewModels).toHaveBeenCalledWith(
    { mode: "github", token: "fake-test-secret" },
    expect.any(AbortSignal),
  );
  const failed = await api.request("/api/review-models", { headers });
  expect(failed.status).toBe(502);
  expect(failed.headers.has("Content-Encoding")).toBe(false);
  expect(await failed.text()).not.toContain("private SDK error");
});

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
      vi.stubEnv("GITHUB_APP_SLUG", override ? "self-hosted-app" : undefined);
      vi.spyOn(constants, "githubAppSlug", "get").mockReturnValue(
        "bundled-app",
      );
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
        .mockResolvedValueOnce(Response.json({ access_token: "test-token" }))
        .mockResolvedValueOnce(
          Response.json({ login: "test-reviewer", email: "not-returned" }),
        );
      const api = app();
      const start = await api.request("/api/auth/github/start", {
        method: "POST",
        headers: { "Accept-Encoding": "gzip" },
      });
      expect(start.headers.has("Content-Encoding")).toBe(false);
      expect(start.headers.has("Vary")).toBe(false);
      expect(await start.json()).toEqual({
        userCode: "TEST-CODE",
        intervalSeconds: 5,
        expiresInSeconds: 900,
      });
      expect(start.headers.get("Cache-Control")).toBe("no-store");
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
      expect(await status()).toEqual({
        mode: "github",
        login: "test-reviewer",
        githubInstallationUrl: `https://github.com/apps/${override ? "self-hosted-app" : "bundled-app"}/installations/new`,
      });
    },
  );

  it.each([undefined, "wrong/app", "other.test?return=away"])(
    "does not offer an unrelated install link for a custom client and invalid or absent slug %s",
    async (slug) => {
      vi.stubEnv("GITHUB_CLIENT_ID", "other-registration");
      vi.stubEnv("GITHUB_APP_SLUG", slug);
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(null, { status: 503 }),
      );
      const api = app();
      const signedIn = await api.request("/api/auth", login);
      const Cookie = signedIn.headers.get("Set-Cookie")?.split(";")[0] ?? "";
      expect(
        await (await api.request("/api/auth", { headers: { Cookie } })).json(),
      ).toEqual({ mode: "github" });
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
