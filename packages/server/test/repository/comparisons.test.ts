import { afterEach, expect, it, vi } from "vitest";
import {
  app,
  azure,
  connect,
  details,
  github,
  login,
  queue,
} from "../fixtures/repository";

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([github, azure])(
  "uses only the repository token owner's effective approval on list and refresh: %s",
  async (url) => {
    const api = app(),
      cookie = await login(api);
    const repositoryId = "00000000-0000-0000-0000-000000000007";
    const viewerId = "12345678-1000-4000-8000-0123456789ab";
    let own = true;
    let vote = "APPROVED",
      identifiable = true,
      incomplete = false;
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
                : { authenticatedUser: { id: viewerId } },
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
      if (path.endsWith("/reviewers"))
        return Response.json({
          value: [
            { id: "group", isContainer: true, vote: 10 },
            { id: "model-user", displayName: "Same Name", vote: 10 },
            {
              id: viewerId.toUpperCase(),
              displayName: "Same Name",
              vote: vote === "APPROVED" ? 5 : 0,
            },
            ...(incomplete ? [{ id: "unknown" }] : []),
          ],
        });
      if (path.endsWith("/diffs/commits"))
        return Response.json({ aheadCount: 1, behindCount: 0 });
      if (path.endsWith("/threads")) return Response.json({ value: [] });
      const row =
        url === github
          ? {
              number: 7,
              state: "open",
              title: "PR",
              user: { id: own ? 21 : 32, login: "author" },
              head: { ref: "topic" },
              base: { ref: "main" },
              comments: 0,
              review_comments: 0,
            }
          : {
              pullRequestId: 7,
              status: "active",
              title: "PR",
              createdBy: {
                id: own ? viewerId : repositoryId,
                displayName: "Author",
              },
              repository: { id: repositoryId },
              sourceRefName: "topic",
              targetRefName: "main",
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
      authoredByMe: true,
      approvedByMe: true,
      approvalCount: 2,
      hasComments: url === github,
    });
    own = false;
    for (vote of ["CHANGES_REQUESTED", "DISMISSED"]) {
      const response = await api.request(
        `/api/repositories?${new URLSearchParams({ url, pull: "7", view: "status" })}`,
        { headers: { Cookie: cookie } },
      );
      const item = await response.json();
      expect(item).toMatchObject({
        authoredByMe: false,
        approvedByMe: false,
        approvalCount: 1,
        hasComments: url === github,
      });
      expect(JSON.stringify(item)).not.toMatch(
        /private review text|model-user|Same Name/,
      );
    }
    if (url === azure) {
      incomplete = true;
      vote = "APPROVED";
      const partial = await listed();
      expect(partial.approvedByMe).toBe(true);
      expect(partial).not.toHaveProperty("approvalCount");
    }
    identifiable = false;
    const unknown = await listed();
    expect(unknown).not.toHaveProperty("approvedByMe");
    expect(unknown).not.toHaveProperty("authoredByMe");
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
      changedFiles = 3,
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
        if (path.endsWith(`/commits/${head}`))
          return Response.json({
            ...(url === github ? { sha: head } : { commitId: head }),
            committer: { date: "2026-03-16T10:00:00Z" },
          });
        if (path.includes("/compare/")) {
          expect(path).toBe(
            `/repos/acme/reviews/compare/${encodeURIComponent(target)}...${head}`,
          );
          expect(endpoint.searchParams.get("page")).toBe("2");
          return Response.json({ ahead_by: counts[0], behind_by: counts[1] });
        }
        if (path.endsWith("/diffs/commits")) {
          expect(path).toContain(`/${id}/diffs/commits`);
          if (endpoint.searchParams.get("diffCommonCommit") === "true") {
            expect(endpoint.searchParams.get("baseVersion")).toBe(
              "c".repeat(40),
            );
            expect(endpoint.searchParams.get("targetVersion")).toBe(head);
            if (!changedFiles)
              return Response.json({ allChangesIncluded: true, changes: [] });
            if (endpoint.searchParams.get("$skip") === "3")
              return Response.json({
                allChangesIncluded: true,
                changes: [
                  {
                    changeType: "delete",
                    item: { path: null },
                    originalPath: "/old.ts",
                  },
                ],
              });
            return Response.json({
              allChangesIncluded: false,
              changes: [
                {
                  changeType: "edit",
                  item: { gitObjectType: "tree", path: "/src" },
                },
                { changeType: "add", item: { path: "/src/private.ts" } },
                {
                  changeType: "rename",
                  item: { path: "/renamed.ts" },
                  originalPath: "/original.ts",
                },
              ],
            });
          }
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
                updated_at: fork ? undefined : "2026-03-15T12:00:00Z",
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
                lastMergeSourceCommit: {
                  commitId: head,
                  committer: fork
                    ? undefined
                    : { date: "2026-03-12T10:00:00Z" },
                },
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
                  changed_files: changedFiles,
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
      changedFiles: { count: 3, truncated: false },
      ...(url === github
        ? { updatedAt: Date.parse("2026-03-15T12:00:00Z") }
        : { headCommittedAt: Date.parse("2026-03-12T10:00:00Z") }),
    });
    provider.mockClear();
    expect(await (await check()).json()).toEqual(listed);
    expect(provider).toHaveBeenCalledTimes(url === github ? 4 : 7);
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
    changedFiles = 0;
    const fresh = await (await check()).json();
    expect(fresh).toMatchObject({
      headCommit: head,
      headCommittedAt: Date.parse("2026-03-16T10:00:00Z"),
      target,
      comparison: { ahead: 0, behind: 0 },
      changedFiles: { count: 0, truncated: false },
    });
    expect(fresh.updatedAt).toBeUndefined();
    expect(fresh.version).not.toBe(listed.version);
    provider.mockClear();
    closed = true;
    expect(await (await check()).json()).toBeNull();
    expect(provider).toHaveBeenCalledTimes(url === github ? 1 : 2);
  },
);
