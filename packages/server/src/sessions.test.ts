import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ReviewChatRequest } from "@workspace/core/contracts";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { createApp } from "./app";
import {
  connect,
  details,
  fileRequest,
  github,
  login,
  origin,
  queue,
} from "./repository-test-fixture";
import { Sessions } from "./sessions";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function windowsTool(name: string) {
  const windows = process.env.SystemRoot;
  if (!windows) throw new Error("Missing Windows system directory.");
  return join(windows, "System32", name);
}

function privateTestRoot() {
  const root = mkdtempSync(join(tmpdir(), "hodges-server-test-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  if (process.platform === "win32") {
    // The runner's temp directory may grant access to users other than the test account.
    const identity = execFileSync(windowsTool("whoami.exe"), [
      "/user",
      "/fo",
      "csv",
      "/nh",
    ]).toString();
    const sid = /"(S-1-[\d-]+)"$/.exec(identity.trim())?.[1];
    if (!sid) throw new Error("Could not determine the Windows test user SID.");
    execFileSync(windowsTool("icacls.exe"), [
      root,
      "/inheritance:r",
      "/grant:r",
      `*${sid}:(OI)(CI)F`,
    ]);
  }
  return root;
}

function fixture(byokUrls: string[] = [], chat = false) {
  const directory = join(privateTestRoot(), "hosted");
  const report = {
    summary: "Changes a label.\n\nOnly its wording changes.",
    level: "ok" as const,
    scores: fixtureScores(0),
  };
  const engine = {
    ...(chat && {
      answerReview: vi.fn(async () => "Only its wording changed."),
    }),
    listReviewModels: vi.fn(),
    testConnection: vi.fn(),
    summarisePull: vi.fn().mockResolvedValue(report),
    summariseFile: vi.fn().mockResolvedValue({ ...report, findings: [] }),
  };
  const sessions = Sessions.open(directory);
  const f = {
    sessions,
    api: createApp(engine, { origin, byokUrls }, sessions),
    restart(urls = byokUrls) {
      this.sessions.close();
      this.sessions = Sessions.open(directory);
      byokUrls = urls;
      this.api = createApp(engine, { origin, byokUrls }, this.sessions);
    },
    database: join(directory, "hodges.sqlite"),
    engine,
    report,
  };
  onTestFinished(() => f.sessions.close());
  return f;
}

function expectNoPrivateRows(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(db.prepare("SELECT count(*) AS n FROM cache").get()?.n).toBe(0);
  } finally {
    db.close();
  }
}

it.runIf(process.platform === "win32").each(["directory", "key"] as const)(
  "refuses to open hosted storage with a public Windows %s ACL",
  // Checking the directory and key can each start a 10-second PowerShell probe.
  { timeout: 30_000 },
  (location) => {
    const root = privateTestRoot();
    const directory = join(root, "hosted [test]");
    const key = join(directory, "session.key");
    const icacls = windowsTool("icacls.exe");
    if (location === "directory") {
      // The storage directory will inherit this grant from its parent.
      execFileSync(icacls, [root, "/grant", "*S-1-1-0:(OI)(CI)(R)"]);
    } else {
      mkdirSync(directory);
      writeFileSync(key, Buffer.alloc(32));
      execFileSync(icacls, [key, "/grant", "*S-1-1-0:(R)"]);
    }
    expect(() => Sessions.open(directory)).toThrow(
      `Cannot verify private hosted storage permissions for ${location === "key" ? key : directory}.`,
    );
    expect(existsSync(join(directory, "hodges.sqlite"))).toBe(false);
    if (location === "directory") expect(existsSync(key)).toBe(false);
    else expect(readFileSync(key)).toEqual(Buffer.alloc(32));
  },
);

it("restores browser-scoped preferences across restart and sign-out without restoring repository authority", async () => {
  const f = fixture();
  const endpoint = "/api/preferences";
  const get = (Cookie = "") => f.api.request(endpoint, { headers: { Cookie } });
  const put = (Cookie: string, data: unknown, Origin = origin) =>
    f.api.request(endpoint, {
      method: "PUT",
      headers: { Cookie, Origin, "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  const first = await get();
  expect(await first.json()).toBeNull();
  const cookie = first.headers.get("set-cookie")?.split(";")[0] ?? "";
  const auth = await login(f.api);
  const signedIn = `${auth}; ${cookie}`;
  const previous = "https://github.com/acme/previous";
  await put(signedIn, {
    changes: { repository: { action: "add", url: previous } },
  });
  const changed = await put(signedIn, {
    changes: {
      repository: { action: "add", url: github },
      models: { github: "chosen" },
      autoSummarise: false,
      reviewLength: "long",
      concurrentReviews: 2,
    },
  });
  expect(changed.status).toBe(200);
  expect(f.sessions.get(auth.slice("session=".length))?.slots.capacity).toBe(2);
  const expected = await changed.json();
  expect(expected).toMatchObject({
    repositories: [github, previous],
    autoSummarise: false,
    models: { github: "chosen" },
    autoReviewCommits: true,
  });
  const reconnected = await put(signedIn, {
    changes: { repository: { action: "add", url: previous } },
  });
  expect(await reconnected.json()).toEqual(expected);
  expect((await queue(f.api, signedIn, github)).status).toBe(403);
  expect(
    (await put(cookie, { changes: { apiKey: "unexpected" } })).status,
  ).toBe(400);
  expect(
    (
      await put(
        cookie,
        { changes: { autoSummarise: true } },
        "https://different.invalid",
      )
    ).status,
  ).toBe(403);
  await f.api.request("/api/auth", {
    method: "DELETE",
    headers: { Cookie: signedIn },
  });
  f.restart();
  expect(await (await get(cookie)).json()).toEqual(expected);
  expect(await (await get()).json()).toBeNull();
  expect(
    (await put("workspace=forged", { changes: { autoSummarise: true } }))
      .status,
  ).toBe(400);
  expect((await queue(f.api, cookie, github)).status).toBe(401);
  const lateImport = await put(cookie, {
    import: { ...expected, autoSummarise: true, repositories: [] },
  });
  expect(await lateImport.json()).toEqual(expected);
});

it("restores only the cookie's grants and completed reviews; forgetting and cold sign-out remove private data", async () => {
  const f = fixture([], true);
  let denied = false;
  let fileLists = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const auth = new Headers(init?.headers).get("Authorization");
    if (denied || auth !== "Bearer private-repo-token")
      return new Response(null, { status: 401 });
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/7"))
      return Response.json({
        number: 7,
        title: "Label",
        head: { sha: "a".repeat(40) },
        base: { sha: "b".repeat(40) },
      });
    if (path.endsWith("/files")) {
      fileLists++;
      return Response.json([
        { filename: "one.ts", status: "modified", patch: "+label" },
      ]);
    }
    return Response.json([]);
  });
  const a = await login(f.api);
  const b = await login(f.api);
  const grant = { url: github, auth: "token", token: "private-repo-token" };
  expect((await connect(f.api, a, grant)).ok).toBe(true);
  expect((await details(f.api, a, github)).ok).toBe(true);
  const preview = async () => fileRequest(f.api, a, github, "one.ts");
  expect(await (await preview()).json()).toMatchObject({ patch: "+label" });
  const review = await f.api.request(
    `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7" })}`,
    { method: "POST", headers: { Cookie: a } },
  );
  const reviewed = await review.json();
  expect(reviewed).toMatchObject(f.report);
  const chat = (request: ReviewChatRequest) =>
    f.api.request(
      `/api/repositories/chat?${new URLSearchParams({ url: github, pull: "7" })}`,
      {
        method: "POST",
        headers: { Cookie: a, "Content-Type": "application/json" },
        body: JSON.stringify(request),
      },
    );
  expect(
    (
      await chat({
        action: "ask",
        id: reviewed.chatId,
        question: "What changed?",
        expectedTurns: 0,
      })
    ).status,
  ).toBe(200);

  const previousLists = fileLists;
  f.restart();
  const file = readFileSync(f.database);
  for (const secret of [
    "device-test-token",
    grant.token,
    a.slice("session=".length),
    b.slice("session=".length),
  ])
    expect(file.includes(Buffer.from(secret))).toBe(false);
  expect((await queue(f.api, b, github)).status).toBe(403);
  expect(
    await (await chat({ action: "read", id: reviewed.chatId })).json(),
  ).toMatchObject({
    thread: {
      turns: [
        { question: "What changed?", answer: "Only its wording changed." },
      ],
    },
  });
  expect(await (await details(f.api, a, github)).json()).toMatchObject({
    cached: { pull: f.report, files: [{ path: "one.ts", report: f.report }] },
  });
  expect(await (await preview()).json()).toMatchObject({ patch: "+label" });
  expect(fileLists).toBe(previousLists);
  denied = true;
  expect((await preview()).ok).toBe(false);
  denied = false;
  expect(f.engine.summarisePull).toHaveBeenCalledOnce();
  expect((await connect(f.api, b, grant)).ok).toBe(true);
  expect(
    (await (await details(f.api, b, github)).json()).cached,
  ).toBeUndefined();
  expect((await connect(f.api, a, { ...grant, token: "denied" })).ok).toBe(
    false,
  );
  const remove = await f.api.request(
    `/api/repositories?${new URLSearchParams({ url: github })}`,
    {
      method: "DELETE",
      headers: { Cookie: a },
    },
  );
  expect(remove.status).toBe(204);
  f.restart();
  expect((await queue(f.api, a, github)).status).toBe(403);
  expect((await queue(f.api, b, github)).ok).toBe(true);
  expect((await connect(f.api, a, grant)).ok).toBe(true);
  expect(await (await chat({ action: "list" })).json()).toEqual({
    threads: [],
  });
  expect(
    (await (await details(f.api, a, github)).json()).cached,
  ).toBeUndefined();
  f.restart();
  for (const cookie of [a, b])
    expect(
      (
        await f.api.request("/api/auth", {
          method: "DELETE",
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(204);
  f.restart();
  expect((await queue(f.api, a, github)).status).toBe(401);
  expectNoPrivateRows(f.database);
});

it("prunes an offline session and its cache on restart at the original deadline, not an hour after the latest read", async () => {
  vi.useFakeTimers();
  const f = fixture();
  const start = Date.now();
  const cookie = await login(f.api);
  const key = cookie.slice("session=".length);
  vi.setSystemTime(start + 59 * 60_000);
  f.restart();
  const session = f.sessions.get(key);
  expect(session?.expires).toBe(start + 60 * 60_000);
  session?.setGrant({ url: github, auth: "github" });
  session?.scope?.set(github, "fixture", "private", { preview: "sensitive" });
  f.restart();
  expect(f.sessions.get(key)?.scope?.get(github, "fixture", "private")).toEqual(
    { preview: "sensitive" },
  );
  // No timer fires and no browser asks for the expired session.
  vi.setSystemTime(start + 60 * 60_000);
  f.restart();
  expectNoPrivateRows(f.database);
  expect((await queue(f.api, cookie, github)).status).toBe(401);
});

it("does not resurrect a forgotten grant when its live connect validation finishes late", async () => {
  const f = fixture();
  const cookie = await login(f.api);
  let finish!: (res: Response) => void;
  const provider = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const request = vi.spyOn(globalThis, "fetch").mockReturnValue(provider);
  const pending = connect(f.api, cookie, { url: github, auth: "github" });
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  const remove = await f.api.request(
    `/api/repositories?${new URLSearchParams({ url: github })}`,
    { method: "DELETE", headers: { Cookie: cookie } },
  );
  finish(Response.json([]));
  expect(remove.status).toBe(204);
  expect((await pending).status).toBe(400);
  f.restart();
  expect((await queue(f.api, cookie, github)).status).toBe(403);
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
