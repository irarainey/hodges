import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import {
  expectNoPrivateRows,
  fixture,
  storageTestConfig,
} from "../fixtures/session-storage";

vi.setConfig(storageTestConfig);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("does not resume pending device codes but persists and rotates approved GitHub credentials", async () => {
  vi.useFakeTimers();
  vi.stubEnv("GITHUB_CLIENT_ID", "fixture-client");
  const f = fixture();
  const refreshes: string[] = [];
  const profiles: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === "/login/device/code")
      return Response.json({
        device_code: "unused-after-restart",
        user_code: "FIXTURE",
        expires_in: 60,
        interval: 1,
      });
    if (path === "/login/oauth/access_token") {
      const refresh = new URLSearchParams(init?.body?.toString()).get(
        "refresh_token",
      );
      if (refresh) {
        refreshes.push(refresh);
        return Response.json({
          access_token: `renewed-access-${refreshes.length}`,
          refresh_token: `renewed-refresh-${refreshes.length}`,
          expires_in: 60,
        });
      }
      return Response.json({
        access_token: "initial-access",
        refresh_token: "initial-refresh",
        expires_in: 60,
      });
    }
    if (path !== "/user") throw new Error("Unexpected provider read");
    profiles.push(new Headers(init?.headers).get("Authorization") ?? "");
    return Response.json({ login: "fixture" });
  });
  const start = async () => {
    const res = await f.api.request("/api/auth/github/start", {
      method: "POST",
    });
    return res.headers.get("Set-Cookie")?.split(";")[0] ?? "";
  };
  const check = (Cookie: string) =>
    f.api.request("/api/auth/github/check", {
      method: "POST",
      headers: { Cookie },
    });
  const pending = await start();
  f.restart();
  expect((await check(pending)).status).toBe(409);
  expectNoPrivateRows(f.database);
  const cookie = await start();
  vi.advanceTimersByTime(1000);
  expect(await (await check(cookie)).json()).toBe(true);
  f.restart();
  const status = async () =>
    (await f.api.request("/api/auth", { headers: { Cookie: cookie } })).json();
  expect(await status()).toMatchObject({ mode: "github", login: "fixture" });
  vi.advanceTimersByTime(60_000);
  expect(await status()).toMatchObject({ mode: "github", login: "fixture" });
  f.restart();
  expect(await status()).toMatchObject({ mode: "github", login: "fixture" });
  vi.advanceTimersByTime(60_000);
  expect(await status()).toMatchObject({ mode: "github", login: "fixture" });
  expect(profiles).toEqual([
    "Bearer initial-access",
    "Bearer renewed-access-1",
    "Bearer renewed-access-1",
    "Bearer renewed-access-2",
  ]);
  expect(refreshes).toEqual(["initial-refresh", "renewed-refresh-1"]);
  const file = readFileSync(f.database);
  for (const secret of [
    "initial-access",
    "initial-refresh",
    "renewed-access",
    "renewed-refresh",
    "unused-after-restart",
  ])
    expect(file.includes(Buffer.from(secret))).toBe(false);
});

it("rechecks the operator's BYOK allowlist before using restored credentials", async () => {
  const baseUrl = "https://provider.test/v1";
  const f = fixture([baseUrl]);
  const auth = await f.api.request("/api/auth", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "byok",
      provider: "openai",
      model: "test",
      apiKey: "private-model-key",
      baseUrl,
    }),
  });
  const headers = {
    Cookie: auth.headers.get("Set-Cookie")?.split(";")[0] ?? "",
  };
  f.restart();
  expect(await (await f.api.request("/api/auth", { headers })).json()).toEqual({
    mode: "byok",
    model: "test",
    provider: "openai",
  });
  expect(
    readFileSync(f.database).includes(Buffer.from("private-model-key")),
  ).toBe(false);
  f.restart([]);
  expect((await f.api.request("/api/review-models", { headers })).status).toBe(
    401,
  );
  expect(f.engine.listReviewModels).not.toHaveBeenCalled();
  expectNoPrivateRows(f.database);
});
