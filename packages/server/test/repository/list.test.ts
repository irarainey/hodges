import { afterEach, expect, it, vi } from "vitest";
import {
  app,
  azure,
  connect,
  github,
  login,
  queue,
} from "../fixtures/repository";

afterEach(() => {
  vi.restoreAllMocks();
});

it("verifies a GitHub connection with the session's token and returns only open PR summaries", async () => {
  const api = app(),
    cookie = await login(api);
  const row = {
    number: 4,
    title: "Change",
    created_at: "2026-03-08T06:30:01Z",
    updated_at: "2026-03-09T12:00:00Z",
    user: { login: "reviewer" },
    head: { ref: "topic" },
    base: { ref: "main" },
    extra: "not public",
  };
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/pulls/4"))
        return Response.json({ ...row, comments: 1, review_comments: 0 });
      if (pathname === "/user") return new Response(null, { status: 403 });
      if (pathname.endsWith("/reviews")) return Response.json([]);
      return Response.json([row], {
        headers: { Link: '<https://api.github.com/>; rel="next"' },
      });
    });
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
        openedAt: Date.parse("2026-03-08T06:30:01Z"),
        updatedAt: Date.parse("2026-03-09T12:00:00Z"),
        author: "reviewer",
        hasComments: true,
        commentCount: 1,
        approvalCount: 0,
        source: "topic",
        target: "main",
        comparison: { unavailable: expect.any(String) },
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
  expect(fetcher).toHaveBeenCalledTimes(5);
});

it("keeps PRs readable when comparisons are denied or counts are incomplete", async () => {
  const api = app(),
    cookie = await login(api);
  const rows = [1, 2, 3].map((number) => ({
    number,
    title: "Work",
    base: { ref: "develop" },
    head: { ref: `topic-${number}`, sha: String(number).repeat(40) },
  }));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const { pathname } = new URL(String(address));
    if (pathname.endsWith("/pulls")) return Response.json(rows);
    if (pathname.endsWith(rows[0].head.sha))
      return new Response(null, { status: 403 });
    if (pathname.endsWith(rows[1].head.sha))
      return Response.json({ ahead_by: 5 });
    return Response.json({ ahead_by: 0, behind_by: 7 });
  });
  await connect(api, cookie, { url: github, auth: "github" });
  const response = await queue(api, cookie, github);
  expect(response.status).toBe(200);
  expect((await response.json()).items).toMatchObject([
    {
      number: 1,
      target: "develop",
      comparison: { unavailable: expect.stringContaining("Contents") },
    },
    {
      number: 2,
      target: "develop",
      comparison: { unavailable: expect.any(String) },
    },
    { number: 3, target: "develop", comparison: { ahead: 0, behind: 7 } },
  ]);
});

it("recovers only provable counts with PR-only access on queue load and refresh", async () => {
  const api = app(),
    cookie = await login(api);
  const base = "a".repeat(40);
  const row = {
    number: 7,
    title: "Topic",
    base: { ref: "main", sha: base },
    head: { ref: "topic", sha: "b".repeat(40) },
  };
  let parent = base,
    pages = 3,
    status = 403;
  const commitPages: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/pulls")) return Response.json([row]);
    if (url.pathname.endsWith("/pulls/7"))
      return Response.json({ ...row, state: "open", commits: 275 });
    if (url.pathname.includes("/compare/"))
      return new Response(null, { status });
    if (url.pathname.endsWith("/pulls/7/commits")) {
      commitPages.push(url.search);
      return Response.json(
        [{ sha: "c".repeat(40), parents: [{ sha: parent }] }],
        {
          headers: {
            Link: `<https://api.github.com/example?page=2>; rel="next", <https://api.github.com/example?page=${pages}>; rel="last"`,
          },
        },
      );
    }
    throw new Error("Unexpected read");
  });
  await connect(api, cookie, { url: github, auth: "github" });
  const comparison = async () =>
    (await (await queue(api, cookie, github)).json()).items[0].comparison;
  expect(await comparison()).toEqual({ ahead: 3, behind: 0 });
  parent = "d".repeat(40);
  status = 404;
  expect(await comparison()).toEqual({
    ahead: 3,
    unavailable: expect.stringContaining("Contents"),
  });
  pages = 250;
  expect(await comparison()).toEqual({ unavailable: expect.any(String) });
  const refreshed = await api.request(
    `/api/repositories?${new URLSearchParams({ url: github, pull: "7", view: "status" })}`,
    { headers: { Cookie: cookie } },
  );
  expect((await refreshed.json()).comparison).toEqual({
    ahead: 275,
    unavailable: expect.any(String),
  });
  status = 429;
  expect(await comparison()).toEqual({
    unavailable: expect.stringContaining("rate-limiting"),
  });
  expect(commitPages).toEqual(Array(4).fill("?per_page=1"));
});

it("keeps an Azure Code: Read token on the host and pages active PRs without following provider links", async () => {
  const api = app(),
    cookie = await login(api);
  const item = {
    pullRequestId: 7,
    title: "Change",
    creationDate: "2026-03-08T01:30:01.1234567-05:00",
    createdBy: { displayName: "Reviewer" },
    sourceRefName: "refs/heads/topic",
    targetRefName: "refs/heads/main",
  };
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/Changes"))
        return Response.json({ id: "00000000-0000-0000-0000-000000000001" });
      if (pathname.endsWith("/diffs/commits"))
        return Response.json({ aheadCount: 5, behindCount: 0 });
      if (pathname.endsWith("/7/threads"))
        return Response.json({
          value: [
            { comments: [{ commentType: "text", content: "private thread" }] },
          ],
        });
      if (pathname.endsWith("/8/threads"))
        return Response.json({
          value: [
            {
              comments: [
                { commentType: "text", isDeleted: true },
                { commentType: "system" },
              ],
            },
          ],
        });
      if (pathname.endsWith("/threads"))
        return new Response(null, { status: 503 });
      return Response.json({
        value: Array.from({ length: 31 }, (_, i) => ({
          ...item,
          pullRequestId: 7 + i,
        })),
      });
    });
  expect(
    await (
      await connect(api, cookie, {
        url: azure.replace("https://", "https://acme@"),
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
    openedAt: Date.parse("2026-03-08T06:30:01.123Z"),
    author: "Reviewer",
    source: "topic",
    target: "main",
    comparison: { ahead: 5, behind: 0 },
    hasComments: true,
    commentCount: 1,
  });
  expect(data.items[1].hasComments).toBe(false);
  expect(data.items[2].hasComments).toBeNull();
  expect(JSON.stringify(data)).not.toContain("private thread");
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
