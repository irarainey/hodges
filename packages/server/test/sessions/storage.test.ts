import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReviewChatRequest } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { HttpApiClient } from "../../../web/src/api/http";
import { serverActivity } from "../../src/observability/activity";
import { Sessions } from "../../src/sessions/sessions";
import {
  connect,
  details,
  fileRequest,
  github,
  login,
  queue,
} from "../fixtures/repository";
import {
  expectNoPrivateRows,
  fixture,
  privateTestRoot,
  storageTestConfig,
  windowsTool,
} from "../fixtures/session-storage";

vi.setConfig(storageTestConfig);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("clears every repository in the signed-in cache, without touching preferences, grants or another session", async () => {
  const f = fixture();
  const records = captureActivity(serverActivity);
  const key = f.sessions.create({ mode: "github", token: "private-token" });
  const second = f.sessions.create({ mode: "github", token: "private-other" });
  const own = f.sessions.get(key);
  const other = f.sessions.get(second);
  expect.assert(own?.scope && other?.scope);
  const repos = [github, "https://github.com/private-team/private-project"];
  for (const url of repos) {
    own.setGrant({ url, auth: "github" });
    own.scope.set(url, "cached-patch", "private-path", "+private-line");
    own.reviews
      .beginPull(url, 7, {
        title: "Private",
        description: "",
        revision: "revision",
        commits: { items: [], truncated: false },
        files: { items: [], truncated: false },
      })
      .savePull(f.report);
  }
  other.scope.set(
    github,
    "cached-patch",
    "private-path",
    "private-other-patch",
  );
  f.sessions
    .preferences("private-workspace")
    .update({ changes: { autoSummarise: false } });
  const path = "/api/repositories/cache";
  const headers = { Cookie: `session=${key}` };
  expect((await f.api.request(path, { method: "DELETE" })).status).toBe(401);
  expect(
    (
      await f.api.request(path, {
        method: "DELETE",
        headers: { ...headers, Origin: "https://private-other.example" },
      })
    ).status,
  ).toBe(403);
  expect(own.scope.has(repos[1], "cached-patch", "private-path")).toBe(true);
  const signal = own.sources.signal(github, own.lifetime.signal);
  const client = new HttpApiClient(async (path, init) =>
    f.api.request(String(path), { ...init, headers }),
  );
  await client.clearReviewData();
  expect(signal.aborted).toBe(true);
  for (const url of repos)
    expect(own.reviews.displayRating(url, 7)).toBeUndefined();
  expect(records).toContainEqual(
    expect.objectContaining({
      action: "clearReviewData",
      outcome: "completed",
      httpStatus: 204,
    }),
  );
  expect(JSON.stringify(records)).not.toMatch(/private-|acme|github\.com/);
  f.restart();
  const restored = f.sessions.get(key);
  expect.assert(restored?.scope);
  expect(await restored.read()).toMatchObject({ mode: "github" });
  for (const url of repos) {
    expect(restored.grant(url)?.url).toBe(url);
    expect(restored.scope.has(url, "cached-patch", "private-path")).toBe(false);
    expect(restored.reviews.displayRating(url, 7)).toBeUndefined();
  }
  expect(
    f.sessions.preferences("private-workspace").read()?.autoSummarise,
  ).toBe(false);
  expect(
    f.sessions.get(second)?.scope?.get(github, "cached-patch", "private-path"),
  ).toBe("private-other-patch");
});

it.runIf(process.platform === "win32").each(["directory", "key"] as const)(
  "refuses to open hosted storage with a public Windows %s ACL",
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
