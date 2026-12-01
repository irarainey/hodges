import { afterEach, expect, it, vi } from "vitest";
import {
  authStatus,
  GitHubConnection,
  GitHubLogin,
  githubRequest,
} from "../../src/auth/github-login";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shares a rotating grant across concurrent 401s and retries each read just once", async () => {
  const auth = new GitHubConnection({
    mode: "github",
    token: "old-access",
    refresh: { token: "one-use", clientId: "test-app" },
  });
  const exchange = vi.fn().mockResolvedValue(
    Response.json({
      access_token: "next-access",
      refresh_token: "next-refresh",
      expires_in: 3600,
    }),
  );
  vi.stubGlobal("fetch", exchange);
  const send = vi.fn(
    async (_token: string) => new Response(null, { status: 401 }),
  );
  await Promise.all([githubRequest(auth, send), githubRequest(auth, send)]);
  expect(exchange).toHaveBeenCalledOnce();
  expect(exchange.mock.calls[0][1].body.toString()).toBe(
    "client_id=test-app&grant_type=refresh_token&refresh_token=one-use",
  );
  expect(send.mock.calls.flat()).toEqual([
    "old-access",
    "old-access",
    "next-access",
    "next-access",
  ]);
});

it("marks rejected or unrenewable sign-ins for reconnect without invalidating an offline account", async () => {
  const legacy = { mode: "github", token: "legacy" } as const;
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(
      Response.json({ error: "bad_refresh_token" }, { status: 400 }),
    );
  vi.stubGlobal("fetch", fetch);
  expect((await authStatus(legacy)).needsReconnect).toBe(true);
  expect((await authStatus(legacy)).needsReconnect).toBeUndefined();
  const connection = new GitHubConnection({
    ...legacy,
    refresh: { clientId: "app", token: "revoked", accessExpiresAt: 1 },
  });
  expect((await authStatus(connection)).needsReconnect).toBe(true);
  expect((await authStatus(connection)).needsReconnect).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("only permits copying the displayed user code while its challenge is active", async () => {
  vi.useFakeTimers();
  const challenge = {
    user_code: "AAAA-BBBB",
    device_code: "private-device-code",
    expires_in: 60,
    interval: 5,
  };
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(challenge));
  vi.stubGlobal("fetch", fetch);
  const login = await GitHubLogin.start("fixture");
  expect(login.userCodeForCopy("AAAA-BBBB")).toBe("AAAA-BBBB");
  for (const wrong of ["OLDER-CODE", challenge.device_code, undefined])
    expect(() => login.userCodeForCopy(wrong)).toThrow(/no longer current/);
  vi.advanceTimersByTime(60_000);
  expect(() => login.userCodeForCopy("AAAA-BBBB")).toThrow(/no longer current/);

  fetch
    .mockResolvedValueOnce(Response.json(challenge))
    .mockResolvedValueOnce(Response.json({ access_token: "fixture" }));
  const approved = await GitHubLogin.start("fixture");
  vi.advanceTimersByTime(5_000);
  await approved.check();
  expect(() => approved.userCodeForCopy("AAAA-BBBB")).toThrow(
    /no longer current/,
  );
});
