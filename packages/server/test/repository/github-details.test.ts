import { afterEach, expect, it, vi } from "vitest";
import { app, connect, details, github, login } from "../fixtures/repository";

afterEach(() => {
  vi.restoreAllMocks();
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
        case "/user":
          return Response.json({ id: 21 });
        case "/repos/acme/reviews/pulls/7/reviews":
          return Response.json([
            { user: { id: 32 }, state: "APPROVED", body: "Review summary" },
            { user: { id: 21 }, state: "PENDING", body: "Unpublished" },
          ]);
        case "/repos/acme/reviews/pulls/7":
          return Response.json({
            number: 7,
            title: "Rename files",
            user: { id: 21, login: "private-author" },
            body: "First line\n\nSecond line",
            commits: 3,
            changed_files: 3,
            review_comments: 1,
            comments: 2,
          });
        case "/repos/acme/reviews/pulls/7/commits":
          return Response.json([
            {
              sha: "initial",
              commit: {
                message: "Start rename",
                committer: { date: "2026-01-01T08:00:00Z" },
              },
            },
            {
              sha: "abcd1234",
              commit: {
                message: "Retire old name",
                committer: { date: "2026-01-01T13:00:00+02:00" },
              },
            },
            {
              sha: "docs",
              commit: {
                message: "Update docs",
                author: { date: "2026-01-01T09:00:00Z" },
              },
            },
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
    hasComments: true,
    authoredByMe: true,
    commentCount: 4,
    approvedByMe: false,
    approvalCount: 1,
    description: "First line\n\nSecond line",
    commits: {
      items: [
        {
          id: "abcd1234",
          message: "Retire old name",
          committedAt: Date.parse("2026-01-01T11:00:00Z"),
        },
        {
          id: "docs",
          message: "Update docs",
          committedAt: Date.parse("2026-01-01T09:00:00Z"),
        },
        {
          id: "initial",
          message: "Start rename",
          committedAt: Date.parse("2026-01-01T08:00:00Z"),
        },
      ],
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
  expect(provider).toHaveBeenCalledTimes(6);
});
