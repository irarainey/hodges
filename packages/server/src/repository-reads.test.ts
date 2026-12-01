import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { createApp } from "./app";
import {
  app,
  azure,
  connect,
  details,
  fileRequest,
  github,
  login,
  origin,
  queue,
} from "./repository-test-fixture";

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
    commentCount: 4,
    approvedByMe: false,
    approvalCount: 1,
    description: "First line\n\nSecond line",
    commits: {
      items: [
        { id: "abcd1234", message: "Retire old name" },
        { id: "docs", message: "Update docs" },
        { id: "initial", message: "Start rename" },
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

it("loads only the selected file's bounded patch and checks it again before calling the model", async () => {
  const unchanged = {
    score: 0,
    reason: "The edit does not change the guidance.",
  };
  const fileReport = {
    level: "ok",
    scores: {
      safety: unchanged,
      completeness: unchanged,
      clarity: unchanged,
    },
    summary: "Only the selected file changed.",
    findings: [],
  };
  const summariseFile = vi.fn().mockResolvedValue(fileReport);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull: vi.fn(),
      summariseFile,
      combineFileSummaries: async () => ({ summary: fileReport.summary }),
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api),
    other = await login(api);
  const path = "docs/a & b#1.md";
  let patch = `@@ -1 +1,1501 @@\n-old\n+new\n${"+context\n".repeat(1500)}`;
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
    412,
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
  expect(await reviewed.json()).toEqual({
    ...fileReport,
    reviewedChunks: 2,
    reviewedAt: expect.any(Number),
  });
  const { extra, displayComplete } = preview;
  expect(preview.patch + extra).toBe(patch);
  expect(displayComplete).toBe(true);
  expect(
    summariseFile.mock.calls.flatMap(([, part]) =>
      part.patch.split("\n").slice(1),
    ),
  ).toEqual(patch.trimEnd().split("\n").slice(1));
  expect(JSON.stringify(preview)).not.toMatch(
    /private contents|Other metadata/,
  );
  patch = "+newer revision";
  expect(
    (await fileRequest(api, cookie, github, path, preview.fingerprint)).status,
  ).toBe(412);
  expect(summariseFile).toHaveBeenCalledTimes(2);
});

it.each([undefined, "@@ -1 +1 @@\n-old"])(
  "reconstructs a missing or truncated GitHub lockfile patch against the merge base (%s)",
  async (patch) => {
    const api = app(),
      cookie = await login(api);
    const head = "1".repeat(40),
      base = "2".repeat(40),
      common = "3".repeat(40);
    const unchanged = "dependency: unchanged\n".repeat(14_000);
    const after = `${unchanged}version: 2\n`;
    const blob = createHash("sha1")
      .update(`blob ${after.length}\0${after}`)
      .digest("hex");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const url = new URL(String(address));
      if (url.pathname.endsWith("/pulls")) return Response.json([]);
      if (url.pathname.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          head: { sha: head },
          base: { sha: base },
        });
      if (url.pathname.endsWith("/pulls/7/files"))
        return Response.json([
          {
            filename: "example.lock",
            status: "modified",
            sha: blob,
            patch,
            additions: 1,
            deletions: 1,
          },
        ]);
      if (url.pathname.endsWith(`/git/blobs/${blob}`))
        return new Response(after);
      if (url.pathname.endsWith(`/compare/${base}...${head}`))
        return Response.json({ merge_base_commit: { sha: common } });
      if (
        url.pathname.endsWith("/contents/example.lock") &&
        url.searchParams.get("ref") === common
      )
        return new Response(`${unchanged}version: 1\n`);
      throw new Error("Unexpected endpoint");
    });
    expect(
      (await connect(api, cookie, { url: github, auth: "github" })).ok,
    ).toBe(true);
    expect(
      await (await fileRequest(api, cookie, github, "example.lock")).json(),
    ).toMatchObject({
      kind: "patch",
      partial: false,
      patch: expect.stringContaining("-version: 1\n+version: 2"),
    });
  },
);

it.each([true, false])(
  "reads Azure commits and PR-wide changes (iteration support: %s)",
  async (supportsIterations) => {
    const summariseFile = vi.fn().mockResolvedValue({
      findings: [],
      scores: fixtureScores(0),
      summary: "Review excerpt.",
      level: "unrated",
    });
    const api = createApp(
        {
          listReviewModels: vi.fn(),
          testConnection: vi.fn(),
          summarisePull: vi.fn(),
          summariseFile,
          combineFileSummaries: async () => ({
            summary:
              "Reviewed all segments.\n\nThe file contains one long line.",
          }),
        },
        { origin, byokUrls: [] },
      ),
      cookie = await login(api),
      id = "00000000-0000-0000-0000-000000000007",
      before = "a".repeat(40),
      after = "b".repeat(40);
    const itemReads: [string | null, string | null][] = [];
    let largeBytes = 400_000;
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
                value: [
                  {
                    commitId: "second",
                    comment: "Next",
                    committer: { date: "2026-01-02T12:00:00Z" },
                  },
                ],
              })
            : Response.json(
                {
                  value: [
                    {
                      commitId: "first",
                      comment: "Start",
                      committer: { date: "2026-01-01T12:00:00Z" },
                    },
                  ],
                },
                { headers: { "x-ms-continuationtoken": "more+1" } },
              );
        case `${id}/pullrequests/7/threads`:
          return Response.json({
            value: [
              {
                comments: [
                  { commentType: "system" },
                  { commentType: "text", isDeleted: true },
                ],
              },
              { isDeleted: true, comments: [{ commentType: "text" }] },
              ...(supportsIterations
                ? [
                    {
                      comments: [
                        { commentType: "text", content: "private thread body" },
                        { commentType: "text", content: "private reply" },
                      ],
                    },
                  ]
                : []),
            ],
          });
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
          if (
            file === "/large" &&
            url.searchParams.get("$format") === "octetStream"
          )
            return new Response("x".repeat(largeBytes), {
              headers: { "content-type": "application/octet-stream" },
            });
          if (file === "/large")
            return Response.json({ content: "x".repeat(largeBytes) });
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
      version: expect.any(String),
      hasComments: supportsIterations,
      commentCount: supportsIterations ? 2 : 0,
      headCommit: after,
      revision: JSON.stringify([after, supportsIterations ? before : "base"]),
      description: "",
      title: "Update files",
      commits: {
        items: [
          { id: "second", message: "Next" },
          { id: "first", message: "Start" },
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
      412,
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
    expect(
      await (await fileRequest(api, cookie, azure, "/binary")).json(),
    ).toMatchObject({
      kind: "unavailable",
      reason: expect.stringContaining("Binary"),
    });
    const large = await (
      await fileRequest(api, cookie, azure, "/large")
    ).json();
    expect(large).toMatchObject({
      kind: "patch",
      partial: true,
      displayComplete: true,
    });
    expect(large.patch.length).toBeLessThanOrEqual(24_000);
    expect(large.extra.length).toBeGreaterThan(300_000);
    expect(itemReads).toEqual([
      ["/old.ts", before],
      ["/src/test.ts", after],
      ["/removed.ts", before],
      ["/binary", after],
      ["/large", after],
    ]);
    expect(
      await (
        await fileRequest(api, cookie, azure, "/large", large.fingerprint)
      ).json(),
    ).toMatchObject({ reviewedChunks: summariseFile.mock.calls.length });
    expect(
      summariseFile.mock.calls
        .map(([, part]) => part.patch.split("\n")[1].slice(1))
        .join(""),
    ).toBe("x".repeat(largeBytes));
    expect(summariseFile.mock.calls[0][1]).not.toHaveProperty("extra");
    largeBytes = 4 * 1024 * 1024 + 1;
    expect(
      await (await fileRequest(api, cookie, azure, "/large")).json(),
    ).toMatchObject({
      kind: "patch",
      partial: true,
    });
  },
);

it.each([github, azure])(
  "uses only the repository token owner's effective approval on list and refresh: %s",
  async (url) => {
    const api = app(),
      cookie = await login(api);
    const repositoryId = "00000000-0000-0000-0000-000000000007";
    let vote = "APPROVED",
      identifiable = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
      const endpoint = new URL(String(address));
      const path = endpoint.pathname;
      expect(init?.method).toBe("GET");
      expect(new Headers(init?.headers).get("authorization")).toBe(
        url === github
          ? "Bearer private-repo-token"
          : `Basic ${btoa(":private-repo-token")}`,
      );
      if (path === "/user" || path === "/acme/_apis/connectionData")
        return identifiable
          ? Response.json(
              url === github
                ? { id: 21 }
                : { authenticatedUser: { id: "repo-user" } },
            )
          : new Response(null, { status: 403 });
      if (path.endsWith("/reviews")) {
        return endpoint.searchParams.get("page") === "1"
          ? Response.json([{ user: { id: 21 }, state: "APPROVED" }], {
              headers: { Link: '<unused>; rel="next"' },
            })
          : Response.json([
              { user: { id: 21 }, state: vote },
              {
                user: { id: 21 },
                state: "COMMENTED",
                body: "private review text",
              },
              { user: { id: 32 }, state: "APPROVED" },
            ]);
      }
      if (path.endsWith("/Changes")) return Response.json({ id: repositoryId });
      if (path.endsWith("/diffs/commits"))
        return Response.json({ aheadCount: 1, behindCount: 0 });
      if (path.endsWith("/threads")) return Response.json({ value: [] });
      const row =
        url === github
          ? {
              number: 7,
              state: "open",
              title: "PR",
              head: { ref: "topic" },
              base: { ref: "main" },
              comments: 0,
              review_comments: 0,
            }
          : {
              pullRequestId: 7,
              status: "active",
              title: "PR",
              repository: { id: repositoryId },
              sourceRefName: "topic",
              targetRefName: "main",
              reviewers: [
                { id: "group", isContainer: true, vote: 10 },
                { id: "model-user", displayName: "Same Name", vote: 10 },
                {
                  id: "REPO-USER",
                  displayName: "Same Name",
                  vote: vote === "APPROVED" ? 5 : 0,
                },
              ],
            };
      if (path.endsWith("/7")) return Response.json(row);
      if (path.endsWith("/pulls") || path.endsWith("/pullrequests"))
        return Response.json(url === github ? [row] : { value: [row] });
      throw new Error("Unexpected endpoint");
    });
    expect(
      (
        await connect(api, cookie, {
          url,
          auth: "token",
          token: "private-repo-token",
        })
      ).ok,
    ).toBe(true);
    const listed = async () =>
      (await (await queue(api, cookie, url)).json()).items[0];
    expect(await listed()).toMatchObject({
      approvedByMe: true,
      approvalCount: 2,
      hasComments: url === github,
    });
    for (vote of ["CHANGES_REQUESTED", "DISMISSED"]) {
      const response = await api.request(
        `/api/repositories?${new URLSearchParams({ url, pull: "7", view: "status" })}`,
        { headers: { Cookie: cookie } },
      );
      const item = await response.json();
      expect(item).toMatchObject({
        approvedByMe: false,
        approvalCount: 1,
        hasComments: url === github,
      });
      expect(JSON.stringify(item)).not.toMatch(
        /private review text|model-user|Same Name/,
      );
    }
    identifiable = false;
    expect(await listed()).not.toHaveProperty("approvedByMe");
  },
);

it.each([github, azure])(
  "compares the PR head against its live target on queue load and individual refresh: %s",
  async (url) => {
    const api = app(),
      cookie = await login(api);
    const id = "00000000-0000-0000-0000-000000000001";
    let head = "a".repeat(40),
      target = "release/v2",
      counts = [4, 1],
      conflict: boolean | null = true,
      draft = true,
      fork = false,
      closed = false;
    let description = "";
    const provider = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (address) => {
        const endpoint = new URL(String(address));
        const path = endpoint.pathname;
        if (path.endsWith("/Changes")) return Response.json({ id });
        if (path.endsWith("/pullrequests/7/commits"))
          return Response.json({ value: [] });
        if (path.includes("/compare/")) {
          expect(path).toBe(
            `/repos/acme/reviews/compare/${encodeURIComponent(target)}...${head}`,
          );
          expect(endpoint.searchParams.get("page")).toBe("2");
          return Response.json({ ahead_by: counts[0], behind_by: counts[1] });
        }
        if (path.endsWith("/diffs/commits")) {
          expect(path).toContain(`/${id}/diffs/commits`);
          if (endpoint.searchParams.get("diffCommonCommit") === "true")
            return Response.json({ allChangesIncluded: true, changes: [] });
          expect(Object.fromEntries(endpoint.searchParams)).toMatchObject({
            baseVersionType: "branch",
            baseVersion: target,
            targetVersionType: fork ? "commit" : "branch",
            targetVersion: fork ? head : "topic",
            $top: "0",
          });
          return Response.json({
            aheadCount: counts[0],
            behindCount: counts[1],
          });
        }
        const row =
          url === github
            ? {
                number: 7,
                title: "Fixture",
                head: { ref: "topic", sha: head },
                base: { ref: target, sha: "base" },
                state: closed ? "closed" : "open",
                draft,
              }
            : {
                pullRequestId: 7,
                title: "Fixture",
                description: path.endsWith("/7")
                  ? description
                  : description.slice(0, 400),
                supportsIterations: false,
                lastMergeTargetCommit: { commitId: "c".repeat(40) },
                sourceRefName: "refs/heads/topic",
                targetRefName: `refs/heads/${target}`,
                ...(fork && { forkSource: { name: "refs/heads/topic" } }),
                lastMergeSourceCommit: { commitId: head },
                repository: { id },
                status: closed ? "completed" : "active",
                isDraft: draft,
                mergeStatus:
                  conflict === null
                    ? "queued"
                    : conflict
                      ? "conflicts"
                      : "succeeded",
              };
        if (path.endsWith("/7"))
          return Response.json(
            url === github
              ? {
                  ...row,
                  review_comments: 2,
                  mergeable: conflict === null ? null : !conflict,
                }
              : row,
          );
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
    expect(provider).toHaveBeenCalledTimes(url === github ? 1 : 2);
    const listed = (await (await queue(api, cookie, url)).json()).items[0];
    expect(listed).toMatchObject({
      target,
      comparison: { ahead: 4, behind: 1 },
      draft: true,
      hasConflicts: true,
      hasComments: url === github ? true : null,
    });
    provider.mockClear();
    expect(await (await check()).json()).toEqual(listed);
    expect(provider).toHaveBeenCalledTimes(4);
    if (url === azure) {
      description = `${"x".repeat(400)} private first ending`;
      const original = await (await check()).json();
      const opened = await (await details(api, cookie, url)).json();
      expect(opened).toMatchObject({
        version: original.version,
        descriptionVersion: original.descriptionVersion,
      });
      description = `${"x".repeat(400)} private second ending`;
      const edited = await (await check()).json();
      expect(edited.version).toBe(original.version);
      expect(edited.descriptionVersion).toEqual(expect.any(String));
      expect(edited.descriptionVersion).not.toBe(original.descriptionVersion);
      expect(JSON.stringify(edited)).not.toContain("private second ending");
    }
    draft = false;
    conflict = null;
    const pending = await (await check()).json();
    expect(pending).not.toHaveProperty("draft");
    expect(pending).not.toHaveProperty("hasConflicts");
    conflict = false;
    const clean = (await (await queue(api, cookie, url)).json()).items[0];
    expect(clean.hasConflicts).toBe(false);
    expect(clean.comparison.behind).toBe(1);
    head = "b".repeat(40);
    fork = true;
    target = "next";
    counts = [0, 0];
    const fresh = await (await check()).json();
    expect(fresh).toMatchObject({
      headCommit: head,
      target,
      comparison: { ahead: 0, behind: 0 },
    });
    expect(fresh.version).not.toBe(listed.version);
    provider.mockClear();
    closed = true;
    expect(await (await check()).json()).toBeNull();
    expect(provider).toHaveBeenCalledTimes(url === github ? 1 : 2);
  },
);

it("verifies a GitHub connection with the session's token and returns only open PR summaries", async () => {
  const api = app(),
    cookie = await login(api);
  const row = {
    number: 4,
    title: "Change",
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
        author: "reviewer",
        hasComments: true,
        commentCount: 1,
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
