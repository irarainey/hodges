import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { createApp } from "./app";

const origin = "https://hodges.test";
const github = "https://github.com/acme/reviews";
const azure = "https://dev.azure.com/acme/Project%20One/_git/Changes";
const app = () =>
  createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull: vi.fn(),
      summariseFile: vi.fn(),
    },
    { origin, byokUrls: [] },
  );
type App = ReturnType<typeof app>;
async function login(api: App) {
  const response = await api.request("/api/auth", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "github", token: "device-test-token" }),
  });
  const cookie = response.headers.get("Set-Cookie")?.split(";")[0];
  if (!cookie) throw new Error("Expected session cookie");
  return cookie;
}
function connect(api: App, cookie: string, input: unknown) {
  return api.request("/api/repositories", {
    method: "POST",
    headers: { Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
function queue(
  api: App,
  cookie: string,
  url: string,
  page = 1,
  model?: string,
  length?: string,
) {
  return api.request(
    `/api/repositories?${new URLSearchParams({ url, page: String(page), ...(model && { model }), ...(length && { length }) })}`,
    { headers: { Cookie: cookie } },
  );
}
function details(
  api: App,
  cookie: string,
  url: string,
  number = 7,
  model?: string,
  length?: string,
) {
  return api.request(
    `/api/repositories?${new URLSearchParams({ url, pull: String(number), ...(model && { model }), ...(length && { length }) })}`,
    { headers: { Cookie: cookie } },
  );
}
function fileRequest(
  api: App,
  cookie: string,
  url: string,
  file: string,
  fingerprint?: string,
  model?: string,
  length?: string,
) {
  const summary = fingerprint !== undefined;
  return api.request(
    `/api/repositories${summary ? "/summary" : ""}?${new URLSearchParams({
      url,
      file,
      pull: "7",
      ...(summary && { fingerprint }),
      ...(model && { model }),
      ...(length && { length }),
    })}`,
    { method: summary ? "POST" : "GET", headers: { Cookie: cookie } },
  );
}
afterEach(() => {
  vi.restoreAllMocks();
});

it("forgets only the selected grant in the current session, without contacting the provider", async () => {
  const api = app();
  const a = await login(api);
  const b = await login(api);
  const other = "https://github.com/acme/other";
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json([]));
  for (const [cookie, url] of [
    [a, github],
    [a, other],
    [b, github],
  ])
    expect((await connect(api, cookie, { url, auth: "github" })).ok).toBe(true);
  provider.mockClear();
  const remove = (cookie: string) =>
    api.request(`/api/repositories?${new URLSearchParams({ url: github })}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
  expect((await remove(a)).status).toBe(204);
  expect((await remove(a)).status).toBe(204);
  expect((await remove("")).status).toBe(204);
  expect((await queue(api, a, github)).status).toBe(403);
  expect(provider).not.toHaveBeenCalled();
  expect((await queue(api, a, other)).ok).toBe(true);
  expect((await queue(api, b, github)).ok).toBe(true);
});

it("limits model work to five across sessions and rejects excess requests within a session", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const summarisePull = vi.fn(async () => {
    await gate;
    return {
      summary: "Docs",
      level: "low" as const,
      scores: fixtureScores(1),
      rationale: "Text only",
    };
  });
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull,
    },
    { origin, byokUrls: [] },
  );
  const a = await login(api),
    b = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    Response.json(
      new URL(String(input)).pathname.endsWith("/7")
        ? { number: 7, title: "Guide" }
        : [],
    ),
  );
  for (const cookie of [a, b])
    await connect(api, cookie, { url: github, auth: "github" });
  const request = (Cookie: string) =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7" })}`,
      { method: "POST", headers: { Cookie } },
    );
  const pending = [
    request(a),
    request(a),
    request(a),
    request(a),
    request(a),
    request(b),
  ];
  try {
    await vi.waitFor(() => expect(summarisePull).toHaveBeenCalledTimes(5));
    expect((await request(a)).status).toBe(409);
    expect(
      (
        await api.request("/api/connection", {
          method: "POST",
          headers: { Cookie: a },
        })
      ).status,
    ).toBe(409);
  } finally {
    release();
  }
  expect((await Promise.all(pending)).every((r) => r.ok)).toBe(true);
  expect(summarisePull).toHaveBeenCalledTimes(6);
  expect((await request(a)).ok).toBe(true);
});

it("summarises only granted PRs on an explicit POST and does not expose model failures", async () => {
  const report = {
    summary: "Renames the guide.",
    level: "low",
    scores: fixtureScores(1),
    rationale: "Only documentation changed.",
  } as const;
  const model = vi
    .fn()
    .mockRejectedValueOnce(new Error("private SDK response"))
    .mockResolvedValue(report);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull: model,
      summariseFile: vi.fn(),
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api);
  const request = (Cookie: string, method = "POST") =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7" })}`,
      { method, headers: { Cookie } },
    );
  expect((await request("")).status).toBe(401);
  expect((await request(cookie)).status).toBe(403);
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      return Response.json(
        path.endsWith("/pulls/7")
          ? { number: 7, title: "Rename guide", body: "Selected PR" }
          : [],
      );
    });
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  expect((await details(api, cookie, github)).ok).toBe(true);
  expect((await request(cookie, "GET")).ok).toBe(false);
  expect(model).not.toHaveBeenCalled();
  const failed = await request(cookie);
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain("private SDK response");
  expect(await (await request(cookie)).json()).toMatchObject({
    ...report,
    coverage: { reviewed: 0, listed: 0 },
  });
  expect(model).toHaveBeenLastCalledWith(
    expect.objectContaining({ mode: "github" }),
    expect.objectContaining({
      title: "Rename guide",
      description: "Selected PR",
    }),
    expect.any(AbortSignal),
    undefined,
    "medium",
  );
  expect(fetcher.mock.calls.every(([, init]) => init?.method === "GET")).toBe(
    true,
  );
});

it("reads only the selected GitHub PR through its saved grant, follows pages and omits raw patches", async () => {
  const api = app(),
    cookie = await login(api);
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address, init) => {
      const url = new URL(String(address));
      expect(init).toMatchObject({
        method: "GET",
        redirect: "error",
        headers: { Authorization: "Bearer device-test-token" },
      });
      expect(url.origin).toBe("https://api.github.com");
      switch (url.pathname) {
        case "/repos/acme/reviews/pulls":
          return Response.json([]);
        case "/repos/acme/reviews/pulls/7":
          return Response.json({
            number: 7,
            title: "Rename files",
            body: "First line\n\nSecond line",
            commits: 1,
            changed_files: 3,
          });
        case "/repos/acme/reviews/pulls/7/commits":
          return Response.json([
            { sha: "abcd1234", commit: { message: "Retire old name" } },
          ]);
        case "/repos/acme/reviews/pulls/7/files":
          return url.searchParams.get("page") === "1"
            ? Response.json(
                [
                  {
                    filename: "new.ts",
                    previous_filename: "old.ts",
                    status: "renamed",
                    patch: "not returned",
                  },
                ],
                { headers: { Link: '<https://elsewhere.test/>; rel="next"' } },
              )
            : Response.json([{ filename: "docs.md", status: "added" }]);
        default:
          throw new Error("Unexpected endpoint");
      }
    });
  expect((await details(api, cookie, github)).status).toBe(403);
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  provider.mockClear();
  expect((await details(api, await login(api), github)).status).toBe(403);
  expect((await details(api, cookie, github, -1)).status).toBe(400);
  expect(provider).not.toHaveBeenCalled();
  expect(await (await details(api, cookie, github)).json()).toEqual({
    title: "Rename files",
    description: "First line\n\nSecond line",
    commits: {
      items: [{ id: "abcd1234", message: "Retire old name" }],
      truncated: false,
    },
    files: {
      items: [
        { path: "new.ts", previousPath: "old.ts", status: "renamed" },
        { path: "docs.md", status: "added" },
      ],
      truncated: true,
    },
  });
  expect(provider).toHaveBeenCalledTimes(4);
});

it("restores reviews for this session and head and reuses only verified files on a new commit", async () => {
  let head = "a".repeat(40);
  const pull = {
    level: "low",
    summary: "Updated the guide.",
    scores: {
      ...fixtureScores(null),
      complexity: { score: 1, reason: "No runtime change." },
    },
    rationale: "Docs only.",
  } as const;
  const file = { ...pull, summary: "Added a heading." };
  const updated = { ...pull, summary: "A fresh assessment." };
  const coverage = {
    reviewed: 1,
    listed: 1,
    partialDiffs: 0,
    listTruncated: false,
  };
  const summarisePull = vi
    .fn()
    .mockResolvedValueOnce(pull)
    .mockResolvedValueOnce(updated)
    .mockRejectedValueOnce(new Error("offline"));
  const summariseFile = vi.fn().mockResolvedValue(file);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull,
      summariseFile,
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const path = new URL(String(address)).pathname;
    const row = {
      number: 7,
      title: "Guide",
      head: { sha: head, ref: "docs" },
      base: { ref: "main" },
    };
    if (path.endsWith("/pulls")) return Response.json([row]);
    if (path.endsWith("/pulls/7")) return Response.json(row);
    if (path.endsWith("/files"))
      return Response.json([
        { filename: "guide.md", status: "modified", patch: "+# Guide" },
      ]);
    return Response.json([]);
  });
  const open = async (session = cookie) =>
    (await details(api, session, github)).json();
  const generate = (model?: string, length?: string) =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7", ...(model && { model }), ...(length && { length }) })}`,
      { method: "POST", headers: { Cookie: cookie } },
    );
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  expect((await open()).cached).toBeUndefined();
  const listed = async (session = cookie, model?: string, length?: string) =>
    (await (await queue(api, session, github, 1, model, length)).json())
      .items[0];
  expect((await listed()).reviewLevel).toBeUndefined();
  expect((await generate()).ok).toBe(true);
  expect(await listed()).toMatchObject({
    reviewLevel: "low",
    reviewQualifier: "1 of 6 areas scored",
  });
  const { fingerprint } = await (
    await fileRequest(api, cookie, github, "guide.md")
  ).json();
  const files = [{ path: "guide.md", fingerprint, report: file }];
  expect((await open()).cached).toEqual({ pull: { ...pull, coverage }, files });
  expect(summarisePull).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      title: "Guide",
      changes: [
        {
          path: "guide.md",
          status: "modified",
          patch: "+# Guide",
          partial: false,
          review: {
            summary: file.summary,
            scores: file.scores,
            rationale: file.rationale,
          },
        },
      ],
    }),
    expect.any(AbortSignal),
    undefined,
    "medium",
  );
  expect(summariseFile).toHaveBeenCalledOnce();
  expect(
    (await fileRequest(api, cookie, github, "guide.md", fingerprint)).ok,
  ).toBe(true);
  expect((await open()).cached).toEqual({ files });
  expect(summarisePull).toHaveBeenCalledOnce();
  expect(summariseFile).toHaveBeenCalledTimes(2);

  expect((await generate()).ok).toBe(true);
  expect((await generate()).ok).toBe(false);
  expect((await open()).cached).toEqual({
    pull: { ...updated, coverage },
    files,
  });
  expect(summariseFile).toHaveBeenCalledTimes(2);
  const other = await login(api);
  expect((await connect(api, other, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  expect((await open(other)).cached).toBeUndefined();
  expect((await listed(other)).reviewLevel).toBeUndefined();

  const chosen = "other-model";
  expect((await generate(undefined, "huge")).status).toBe(400);
  expect(
    (await listed(cookie, undefined, "short")).reviewLevel,
  ).toBeUndefined();
  const shortDetails = async () =>
    (await details(api, cookie, github, 7, undefined, "short")).json();
  expect((await shortDetails()).cached).toBeUndefined();
  const shortFile = { ...file, summary: "Short file review" };
  const shortPull = { ...pull, summary: "Short PR review" };
  summariseFile.mockResolvedValueOnce(shortFile);
  expect(
    (
      await fileRequest(
        api,
        cookie,
        github,
        "guide.md",
        fingerprint,
        undefined,
        "short",
      )
    ).ok,
  ).toBe(true);
  expect(summariseFile.mock.lastCall?.[4]).toBe("short");
  summarisePull.mockResolvedValueOnce(shortPull);
  expect((await generate(undefined, "short")).ok).toBe(true);
  expect(summarisePull.mock.lastCall?.[4]).toBe("short");
  expect((await shortDetails()).cached).toMatchObject({
    pull: shortPull,
    files: [{ report: shortFile }],
  });
  expect((await listed(cookie, undefined, "short")).reviewLevel).toBe("low");
  expect(
    (await (await details(api, cookie, github, 7, undefined, "medium")).json())
      .cached,
  ).toEqual({ pull: { ...updated, coverage }, files });
  expect((await listed(cookie, chosen)).reviewLevel).toBeUndefined();
  const forModel = async () =>
    (await details(api, cookie, github, 7, chosen)).json();
  expect((await forModel()).cached).toBeUndefined();
  expect((await generate("invalid model")).status).toBe(400);
  summarisePull.mockResolvedValueOnce(pull);
  expect((await generate(chosen)).ok).toBe(true);
  expect((await listed(cookie, chosen)).reviewLevel).toBe("low");
  expect(summarisePull.mock.lastCall?.[3]).toBe(chosen);
  expect(summariseFile.mock.lastCall?.[3]).toBe(chosen);
  expect((await forModel()).cached).toEqual({
    pull: { ...pull, coverage },
    files,
  });
  expect((await open()).cached).toEqual({
    pull: { ...updated, coverage },
    files,
  });

  // A late result for the old head must not repopulate the invalidated cache.
  let finish!: (value: typeof pull) => void;
  let started!: () => void;
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  summarisePull.mockImplementationOnce(() => {
    started();
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const oldReview = generate();
  await running;
  // Same metadata, returned commit list and file patch; only the provider tip changes.
  head = "b".repeat(40);
  expect((await listed()).reviewLevel).toBeUndefined();
  expect((await open()).cached).toBeUndefined();
  finish(pull);
  const stale = await oldReview;
  expect(stale.status).toBe(400);
  expect(await stale.text()).toContain("PR changed");
  expect((await open()).cached).toBeUndefined();
  const fileCalls = summariseFile.mock.calls.length;
  summarisePull.mockResolvedValueOnce(pull);
  expect((await generate()).ok).toBe(true);
  expect(summariseFile).toHaveBeenCalledTimes(fileCalls);
  expect((await open()).cached).toEqual({ pull: { ...pull, coverage }, files });
  head = "a".repeat(40);
  expect((await open()).cached).toBeUndefined();
  expect((await forModel()).cached).toBeUndefined();
});

it("does not publish a combined review after a file failure and reuses finished work on retry", async () => {
  const report = {
    level: "risky",
    summary: "Changed an interface.",
    scores: {
      ...fixtureScores(null),
      architecture: {
        score: 3,
        reason: "A caller uses the changed interface.",
      },
    },
    rationale: "Check its caller.",
  } as const;
  const summariseFile = vi
    .fn()
    .mockResolvedValueOnce(report)
    .mockRejectedValueOnce(new Error("private model failure"))
    .mockResolvedValue(report);
  const summarisePull = vi.fn().mockResolvedValue(report);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      summarisePull,
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/7"))
      return Response.json({
        number: 7,
        title: "Interface",
        body: "Keep old callers working",
        head: { sha: "tip" },
        changed_files: 4,
      });
    if (path.endsWith("/files"))
      return Response.json([
        { filename: "writer.ts", status: "modified", patch: "-name\n+id" },
        {
          filename: "reader.ts",
          status: "modified",
          patch: "+read(id)",
          additions: 2,
        },
        { filename: "icon.png", status: "added" },
      ]);
    return Response.json([]);
  });
  await connect(api, cookie, { url: github, auth: "github" });
  const generate = () =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7" })}`,
      { method: "POST", headers: { Cookie: cookie } },
    );
  expect((await generate()).ok).toBe(false);
  expect(summarisePull).not.toHaveBeenCalled();
  const result = await (await generate()).json();
  expect(result.coverage).toEqual({
    listed: 3,
    reviewed: 2,
    partialDiffs: 1,
    listTruncated: true,
  });
  expect(summariseFile.mock.calls.map(([, change]) => change.path)).toEqual([
    "writer.ts",
    "reader.ts",
    "reader.ts",
  ]);
  const evidence = {
    summary: report.summary,
    scores: report.scores,
    rationale: report.rationale,
  };
  expect(
    result.fileReviews.find(
      (file: { path: string }) => file.path === "reader.ts",
    )?.report.partialDiff,
  ).toBe(true);
  expect(summarisePull.mock.calls[0][1]).toMatchObject({
    description: "Keep old callers working",
    scope: "whole PR",
    partial: true,
    changes: [
      { path: "writer.ts", patch: "-name\n+id", review: evidence },
      {
        path: "reader.ts",
        patch: "+read(id)",
        partial: true,
        review: evidence,
      },
      {
        path: "icon.png",
        unavailable: expect.stringContaining("no text diff"),
      },
    ],
  });
});

it("loads only the selected file's bounded patch and checks it again before calling the model", async () => {
  const summariseFile = vi
    .fn()
    .mockResolvedValue({ summary: "Only the selected file changed." });
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull: vi.fn(),
      summariseFile,
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api),
    other = await login(api);
  const path = "docs/a & b#1.md";
  let patch = `@@ -1 +1 @@\n-old\n+new\n${"+context\n".repeat(1500)}`;
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const url = new URL(String(address));
      if (url.pathname.endsWith("/pulls")) return Response.json([]);
      if (url.pathname.endsWith("/7"))
        return Response.json({ number: 7, title: "Other metadata" });
      if (!url.pathname.endsWith("/7/files"))
        throw new Error("Unexpected endpoint");
      if (url.searchParams.get("page") === "1")
        return Response.json(
          [
            {
              filename: "other",
              status: "added",
              patch: "+another file's private contents",
            },
          ],
          { headers: { link: '<unused>; rel="next"' } },
        );
      return Response.json([
        { filename: path, status: "modified", patch },
        { filename: "image.png", status: "added" },
      ]);
    });
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  provider.mockClear();
  expect((await fileRequest(api, other, github, path)).status).toBe(403);
  expect((await fileRequest(api, cookie, github, "")).status).toBe(400);
  expect(provider).not.toHaveBeenCalled();
  expect((await fileRequest(api, cookie, github, "not-listed")).status).toBe(
    400,
  );
  const preview = await (await fileRequest(api, cookie, github, path)).json();
  expect(preview).toMatchObject({
    kind: "patch",
    path,
    partial: true,
    patch: expect.stringContaining("-old\n+new"),
  });
  expect(preview.patch.length).toBeLessThan(patch.length);
  expect(
    await (await fileRequest(api, cookie, github, "image.png")).json(),
  ).toMatchObject({
    kind: "unavailable",
    reason: expect.stringContaining("no text diff"),
  });
  expect(
    (await fileRequest(api, cookie, github, "image.png", preview.fingerprint))
      .status,
  ).toBe(400);
  expect(
    (await fileRequest(api, other, github, path, preview.fingerprint)).status,
  ).toBe(403);
  expect(summariseFile).not.toHaveBeenCalled();
  const reviewed = await fileRequest(
    api,
    cookie,
    github,
    path,
    preview.fingerprint,
  );
  expect(reviewed.ok).toBe(true);
  expect(await reviewed.json()).toMatchObject({ partialDiff: true });
  expect(summariseFile.mock.calls[0][1]).toEqual(preview);
  expect(JSON.stringify(preview)).not.toMatch(
    /private contents|Other metadata/,
  );
  patch = "+newer revision";
  expect(
    (await fileRequest(api, cookie, github, path, preview.fingerprint)).status,
  ).toBe(400);
  expect(summariseFile).toHaveBeenCalledTimes(1);
});

it.each([true, false])(
  "reads Azure commits and PR-wide changes (iteration support: %s)",
  async (supportsIterations) => {
    const api = app(),
      cookie = await login(api),
      id = "00000000-0000-0000-0000-000000000007",
      before = "a".repeat(40),
      after = "b".repeat(40);
    const itemReads: [string | null, string | null][] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
      const url = new URL(String(address));
      expect(init).toMatchObject({
        method: "GET",
        headers: { Authorization: `Basic ${btoa(":repo-pat")}` },
      });
      expect(url.origin).toBe("https://dev.azure.com");
      expect(url.searchParams.get("api-version")).toBe("7.1");
      const path = url.pathname.split("/_apis/git/repositories/")[1];
      const entries = [
        { changeType: "edit", item: { isFolder: true, path: "/src" } },
        {
          changeType: "rename, edit",
          originalPath: "/old.ts",
          item: { path: "/src/test.ts" },
        },
        { changeType: "add", item: { path: "/binary" } },
        { changeType: "add", item: { path: "/large" } },
      ];
      switch (path) {
        case "Changes":
          return Response.json({ id });
        case `${id}/pullrequests`:
          return Response.json({ value: [] });
        case `${id}/pullrequests/7`:
          return Response.json({
            pullRequestId: 7,
            title: "Update files",
            repository: { id },
            supportsIterations,
            lastMergeTargetCommit: { commitId: "base" },
            lastMergeSourceCommit: { commitId: after },
          });
        case `${id}/pullrequests/7/commits`:
          return url.searchParams.get("continuationToken") === "more+1"
            ? Response.json({
                value: [{ commitId: "second", comment: "Next" }],
              })
            : Response.json(
                { value: [{ commitId: "first", comment: "Start" }] },
                { headers: { "x-ms-continuationtoken": "more+1" } },
              );
        case `${id}/pullrequests/7/iterations`:
          return Response.json({
            value: [
              {
                id: 3,
                commonRefCommit: { commitId: before },
                sourceRefCommit: { commitId: after },
              },
              { id: 1 },
            ],
          });
        case `${id}/pullrequests/7/iterations/3/changes`:
          expect(url.searchParams.get("$compareTo")).toBe("0");
          return url.searchParams.get("$skip") === "4"
            ? Response.json({
                changeEntries: [
                  { changeType: "delete", item: { path: "/removed.ts" } },
                ],
              })
            : Response.json({
                changeEntries: entries,
                nextSkip: 4,
                nextTop: 100,
              });
        case `${id}/diffs/commits`:
          expect(Object.fromEntries(url.searchParams)).toMatchObject({
            baseVersion: "base",
            targetVersion: after,
            diffCommonCommit: "true",
          });
          return Response.json({
            allChangesIncluded: true,
            commonCommit: before,
            changes: [
              ...entries,
              { changeType: "delete", item: { path: "/removed.ts" } },
            ],
          });
        case `${id}/items`: {
          expect(url.searchParams.get("versionDescriptor.versionType")).toBe(
            "commit",
          );
          const file = url.searchParams.get("path");
          itemReads.push([
            file,
            url.searchParams.get("versionDescriptor.version"),
          ]);
          if (file === "/binary")
            return Response.json({ contentMetadata: { isBinary: true } });
          if (file === "/large")
            return Response.json({ content: "x".repeat(400_000) });
          return Response.json({
            content: file === "/src/test.ts" ? "new line\n" : "old line\n",
          });
        }
        default:
          throw new Error("Unexpected endpoint");
      }
    });
    expect(
      (
        await connect(api, cookie, {
          url: azure,
          auth: "token",
          token: "repo-pat",
        })
      ).ok,
    ).toBe(true);
    expect(await (await details(api, cookie, azure)).json()).toEqual({
      snapshot: expect.any(String),
      revision: JSON.stringify([after, supportsIterations ? before : "base"]),
      description: "",
      title: "Update files",
      commits: {
        items: [
          { id: "first", message: "Start" },
          { id: "second", message: "Next" },
        ],
        truncated: false,
      },
      files: {
        items: [
          {
            path: "/src/test.ts",
            status: "rename, edit",
            previousPath: "/old.ts",
          },
          { path: "/binary", status: "add" },
          { path: "/large", status: "add" },
          { path: "/removed.ts", status: "delete" },
        ],
        truncated: false,
      },
    });
    expect((await fileRequest(api, cookie, azure, "/unlisted")).status).toBe(
      400,
    );
    expect(itemReads).toHaveLength(0);
    expect(
      await (await fileRequest(api, cookie, azure, "/src/test.ts")).json(),
    ).toMatchObject({
      kind: "patch",
      partial: false,
      patch: expect.stringContaining("-old line\n+new line"),
    });
    expect(
      await (await fileRequest(api, cookie, azure, "/removed.ts")).json(),
    ).toMatchObject({ patch: expect.stringContaining("-old line") });
    for (const path of ["/binary", "/large"]) {
      expect(
        await (await fileRequest(api, cookie, azure, path)).json(),
      ).toMatchObject({ kind: "unavailable" });
    }
    expect(itemReads).toEqual([
      ["/old.ts", before],
      ["/src/test.ts", after],
      ["/removed.ts", before],
      ["/binary", after],
      ["/large", after],
    ]);
  },
);

it.each([
  { status: 401, auth: "github", hint: "Sign in again" },
  { status: 401, auth: "token", hint: "expired or revoked" },
  {
    status: 403,
    auth: "github",
    hint: "installed on the repository owner's account",
  },
  { status: 403, auth: "token", hint: "token's resource owner" },
  {
    status: 404,
    auth: "token",
    hint: "Check the repository URL",
  },
  {
    status: 403,
    headers: { "x-ratelimit-remaining": "0" },
    auth: "github",
    hint: "Wait before retrying",
  },
  { status: 429, auth: "token", hint: "Wait before retrying" },
] as const)(
  "explains GitHub HTTP $status for $auth access ($hint) without granting access",
  async ({ status, headers, auth, hint }) => {
    const api = app(),
      cookie = await login(api);
    const request = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("private upstream detail", { status, headers }),
      );
    const response = await connect(api, cookie, {
      url: github,
      auth,
      ...(auth === "token" && { token: "repo-test-token" }),
    });
    expect(response.ok).toBe(false);
    const { error, reconnect } = await response.json();
    expect(error).toContain(`HTTP ${status}`);
    expect(reconnect).toBe(hint === "Wait before retrying" ? undefined : true);
    expect(error).toContain(hint);
    expect(error).not.toMatch(/private upstream detail|repo-test-token/);
    expect((await queue(api, cookie, github)).status).toBe(403);
    expect(request).toHaveBeenCalledOnce();
  },
);

it.each([
  { issue: "installation", hint: "no installation of this app on acme" },
  { issue: "permission", hint: "has not granted pull request read access" },
  { issue: "selection", hint: "does not list acme/reviews" },
  { issue: "inconclusive", hint: "Could not verify the app installation" },
  { issue: "listed", hint: "request ID: ABCD:1234" },
])(
  "diagnoses a private repo 404 ($issue) and retries with the same GitHub sign-in",
  async ({ issue, hint }) => {
    const api = app();
    const cookie = await login(api);
    let canReadPulls = false;
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        expect(init).toMatchObject({
          method: "GET",
          redirect: "error",
          headers: { Authorization: "Bearer device-test-token" },
        });
        const endpoint = new URL(String(url));
        expect(endpoint.origin).toBe("https://api.github.com");
        const notFound = () =>
          new Response("private upstream detail", {
            status: 404,
            headers: { "x-github-request-id": "ABCD:1234" },
          });
        switch (endpoint.pathname) {
          case "/repos/acme/reviews/pulls":
            return canReadPulls ? Response.json([]) : notFound();
          case "/repos/acme/reviews":
            return issue === "listed"
              ? Response.json({ private: true })
              : notFound();
          case "/user":
            return Response.json({
              login: "example-user",
              email: "not-for-ui@example.test",
            });
          case "/user/installations":
            if (issue === "inconclusive")
              return new Response(null, { status: 403 });
            return Response.json(
              issue === "installation"
                ? { total_count: 0, installations: [] }
                : {
                    total_count: 1,
                    installations: [
                      {
                        id: 123,
                        account: { login: "Acme" },
                        permissions:
                          issue === "permission"
                            ? {}
                            : { pull_requests: "read" },
                      },
                    ],
                  },
            );
          case "/user/installations/123/repositories":
            return Response.json(
              issue === "listed"
                ? {
                    total_count: 1,
                    repositories: [
                      { full_name: "Acme/Reviews", private: true },
                    ],
                  }
                : {
                    total_count: 1,
                    repositories: [{ full_name: "Acme/not-for-ui" }],
                  },
            );
          default:
            throw new Error("Unexpected GitHub endpoint");
        }
      });
    const grant = { url: github, auth: "github" };
    const denied = await connect(api, cookie, grant);
    expect(denied.ok).toBe(false);
    const { error, reconnect } = await denied.json();
    expect(reconnect).toBe(
      ["installation", "permission", "selection"].includes(issue)
        ? true
        : undefined,
    );
    expect(error).toContain(
      "HTTP 404 for pull requests on acme/reviews. Signed in as @example-user.",
    );
    expect(error).toContain(hint);
    expect(error).not.toMatch(
      /device-test-token|private upstream detail|not-for-ui/,
    );
    expect((await queue(api, cookie, github)).status).toBe(403);

    canReadPulls = true;
    fetcher.mockClear();
    expect(await (await connect(api, cookie, grant)).json()).toBe(github);
    expect(await (await queue(api, cookie, github)).json()).toEqual({
      items: [],
      more: false,
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

it.each([github, azure])(
  "refreshes one granted PR using only provider metadata: %s",
  async (url) => {
    const api = app(),
      cookie = await login(api);
    const id = "00000000-0000-0000-0000-000000000001";
    let head = "old",
      closed = false;
    const provider = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (address) => {
        const path = new URL(String(address)).pathname;
        if (path.endsWith("/Changes")) return Response.json({ id });
        const row =
          url === github
            ? {
                number: 7,
                title: "Fixture",
                head: { ref: "topic", sha: head },
                base: { ref: "main", sha: "base" },
                state: closed ? "closed" : "open",
              }
            : {
                pullRequestId: 7,
                title: "Fixture",
                sourceRefName: "refs/heads/topic",
                targetRefName: "refs/heads/main",
                lastMergeSourceCommit: { commitId: head },
                repository: { id },
                status: closed ? "completed" : "active",
              };
        if (path.endsWith("/7")) return Response.json(row);
        if (!/\/(pulls|pullrequests)$/.test(path))
          throw Error("Unexpected source read");
        return Response.json(url === github ? [row] : { value: [row] });
      });
    const check = () =>
      api.request(
        `/api/repositories?${new URLSearchParams({ url, pull: "7", view: "status" })}`,
        { headers: { Cookie: cookie } },
      );
    expect((await check()).status).toBe(403);
    expect(provider).not.toHaveBeenCalled();
    expect(
      (await connect(api, cookie, { url, auth: "token", token: "fixture" })).ok,
    ).toBe(true);
    const listed = (await (await queue(api, cookie, url)).json()).items[0];
    provider.mockClear();
    expect(await (await check()).json()).toEqual(listed);
    expect(provider).toHaveBeenCalledTimes(url === github ? 1 : 2);
    head = "new";
    const fresh = await (await check()).json();
    expect(fresh.headCommit).toBe("new");
    expect(fresh.version).not.toBe(listed.version);
    closed = true;
    expect(await (await check()).json()).toBeNull();
  },
);

it("verifies a GitHub connection with the session's token and returns only open PR summaries", async () => {
  const api = app(),
    cookie = await login(api);
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json(
      [
        {
          number: 4,
          title: "Change",
          user: { login: "reviewer" },
          head: { ref: "topic" },
          base: { ref: "main" },
          extra: "not public",
        },
      ],
      { headers: { Link: '<https://api.github.com/>; rel="next"' } },
    ),
  );
  const added = await connect(api, cookie, {
    url: `${github}.git`,
    auth: "github",
  });
  expect(await added.json()).toBe(github);
  const list = await queue(api, cookie, github, 2);
  expect(await list.json()).toEqual({
    items: [
      {
        number: 4,
        title: "Change",
        author: "reviewer",
        source: "topic",
        target: "main",
      },
    ],
    more: true,
  });
  const [url, init] = fetcher.mock.calls[1];
  expect(String(url)).toBe(
    "https://api.github.com/repos/acme/reviews/pulls?state=open&per_page=30&page=2",
  );
  expect(init).toMatchObject({
    method: "GET",
    redirect: "error",
    headers: { Authorization: "Bearer device-test-token" },
  });
  const other = await login(api);
  expect((await queue(api, other, github)).status).toBe(403);
  await api.request("/api/auth", {
    method: "DELETE",
    headers: { Cookie: cookie },
  });
  expect((await queue(api, cookie, github)).status).toBe(401);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("keeps an Azure Code: Read token on the host and pages active PRs without following provider links", async () => {
  const api = app(),
    cookie = await login(api);
  const item = {
    pullRequestId: 7,
    title: "Change",
    createdBy: { displayName: "Reviewer" },
    sourceRefName: "refs/heads/topic",
    targetRefName: "refs/heads/main",
  };
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) =>
      new URL(String(address)).pathname.endsWith("/Changes")
        ? Response.json({ id: "00000000-0000-0000-0000-000000000001" })
        : Response.json({ value: Array(31).fill(item) }),
    );
  expect(
    await (
      await connect(api, cookie, {
        url: azure,
        auth: "token",
        token: "azure-test-token",
      })
    ).json(),
  ).toBe(azure);
  const response = await queue(api, cookie, azure, 2);
  const data = await response.json();
  expect(data.more).toBe(true);
  expect(data.items).toHaveLength(30);
  expect(data.items[0]).toEqual({
    number: 7,
    title: "Change",
    author: "Reviewer",
    source: "topic",
    target: "main",
  });
  expect(String(fetcher.mock.calls[0][0])).toBe(
    "https://dev.azure.com/acme/Project%20One/_apis/git/repositories/Changes?api-version=7.1",
  );
  const [url, init] = fetcher.mock.calls[3];
  const endpoint = new URL(String(url));
  expect(endpoint.origin + endpoint.pathname).toBe(
    "https://dev.azure.com/acme/Project%20One/_apis/git/repositories/00000000-0000-0000-0000-000000000001/pullrequests",
  );
  expect(Object.fromEntries(endpoint.searchParams)).toEqual({
    "api-version": "7.1",
    "searchCriteria.status": "active",
    $skip: "30",
    $top: "31",
  });
  expect(init).toMatchObject({
    method: "GET",
    redirect: "error",
    headers: { Authorization: `Basic ${btoa(":azure-test-token")}` },
  });
});

it("does not register denied access, forward tokens to arbitrary hosts, or use Copilot credentials for Azure", async () => {
  const api = app(),
    cookie = await login(api);
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("private failure", { status: 403 }));
  for (const url of [
    "https://github.com.example.test/acme/reviews",
    "https://user:pass@github.com/acme/reviews",
    `${github}?token=secret`,
  ]) {
    expect(
      (await connect(api, cookie, { url, auth: "token", token: "test" }))
        .status,
    ).toBe(400);
  }
  expect(
    (await connect(api, cookie, { url: azure, auth: "github" })).status,
  ).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
  const denied = await connect(api, cookie, {
    url: github,
    auth: "token",
    token: "separate-test-token",
  });
  expect(denied.status).toBe(400);
  expect(await denied.text()).not.toMatch(
    /private failure|separate-test-token/,
  );
  expect(fetcher.mock.calls[0][1]?.headers).toMatchObject({
    Authorization: "Bearer separate-test-token",
  });
  expect((await queue(api, cookie, github)).status).toBe(403);
});
