import type { AnalysisEngine } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { HttpApiClient } from "../../web/src/api/http";
import { createApp } from "./app";
import { azure, github, origin } from "./repository-test-fixture";
import { Sessions } from "./sessions";

const sha = "a".repeat(40);
const parent = "b".repeat(40);
const signal = () => new AbortController().signal;
afterEach(() => vi.restoreAllMocks());

function fixture(url: string) {
  const sessions = new Sessions();
  const cookie = sessions.create({ mode: "github", token: "fixture-token" });
  sessions
    .get(cookie)
    ?.repositories.set(url, { url, auth: "token", token: "fixture-read" });
  const fields = {
    summary: "Changed a label.\n\nOnly the wording changes.",
    scores: fixtureScores(0),
    level: "ok" as const,
  };
  const summariseFile = vi.fn<AnalysisEngine["summariseFile"]>(async () => ({
    ...fields,
    findings: [],
  }));
  const summarisePull = vi.fn<AnalysisEngine["summarisePull"]>(
    async (_, evidence) => ({
      ...fields,
      summary: `${evidence.scope}\n\nOnly the wording changes.`,
    }),
  );
  const app = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      summarisePull,
    },
    { origin, byokUrls: [] },
    sessions,
  );
  const client = new HttpApiClient((path, init) =>
    Promise.resolve(
      app.request(String(path), {
        ...init,
        headers: { Cookie: `session=${cookie}` },
      }),
    ),
  );
  return { client, summariseFile, summarisePull };
}

it("reviews only the selected GitHub commit, including later pages, without replacing PR evidence", async () => {
  const { client, summariseFile, summarisePull } = fixture(github);
  const commitReads = vi.fn();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const { pathname, searchParams } = new URL(String(address));
    if (pathname.endsWith("/pulls/7"))
      return Response.json({
        number: 7,
        title: "Whole PR title",
        body: "Other PR context",
        head: { sha: parent },
        base: { sha: "base" },
      });
    if (pathname.endsWith("/pulls/7/commits"))
      return Response.json([
        { sha, commit: { message: "Only this commit" } },
        { sha: parent, commit: { message: "Later work" } },
      ]);
    const row = { filename: "one.ts", status: "modified", patch: "+PR tip" };
    if (pathname.endsWith("/pulls/7/files")) return Response.json([row]);
    if (pathname.endsWith(`/commits/${sha}`)) {
      const page = searchParams.get("page");
      commitReads(page);
      return page === "1"
        ? Response.json(
            { sha, files: [{ ...row, patch: "+selected commit" }] },
            { headers: { link: '<ignored>; rel="next"' } },
          )
        : Response.json({
            sha,
            files: [{ filename: "image.png", status: "added" }],
          });
    }
    throw new Error(`Unexpected fixture read: ${pathname}`);
  });
  expect(await client.summarisePull(github, 7, signal())).toMatchObject({
    commitIds: [sha, parent],
  });
  const { cached } = await client.getPullDetails(github, 7);
  expect(cached?.pull?.summary).toBe("whole PR\n\nOnly the wording changes.");
  expect(commitReads).not.toHaveBeenCalled();

  for (const commit of ["", "main", "c".repeat(40)])
    await expect(
      client.summarisePull(github, 7, signal(), { commit }),
    ).rejects.toThrow(/commit/);
  expect(summarisePull).toHaveBeenCalledTimes(1);
  expect(commitReads).not.toHaveBeenCalled();
  const result = await client.summarisePull(
    github,
    7,
    signal(),
    { commit: sha },
    "chosen",
    "long",
  );
  expect(result).toMatchObject({
    revision: sha,
    summary: "commit\n\nOnly the wording changes.",
    coverage: { reviewed: 1, listed: 2 },
  });
  expect(summariseFile.mock.lastCall?.[1].patch).toBe("+selected commit");
  expect(summarisePull.mock.lastCall?.slice(1)).toEqual([
    expect.objectContaining({
      scope: "commit",
      description: "Only this commit",
      commits: [],
    }),
    expect.any(AbortSignal),
    "chosen",
    "long",
  ]);
  expect((await client.getPullDetails(github, 7)).cached).toEqual(cached);
});

it.each([false, true])(
  "reads Azure commit changes against the first parent or the empty tree (root: %s)",
  async (root) => {
    const { client, summariseFile } = fixture(azure);
    const id = "00000000-0000-0000-0000-000000000007";
    const reads: (string | null)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const { pathname, searchParams } = new URL(String(address));
      if (pathname.endsWith("/Changes")) return Response.json({ id });
      if (pathname.endsWith("/pullrequests/7"))
        return Response.json({ pullRequestId: 7, repository: { id } });
      if (pathname.endsWith("/pullrequests/7/commits"))
        return Response.json({ value: [{ commitId: sha, comment: "Commit" }] });
      if (pathname.endsWith(`/commits/${sha}`))
        return Response.json({
          commitId: sha,
          parents: root ? [] : [parent, "c".repeat(40)],
          comment: "Full commit",
        });
      if (!root && pathname.endsWith("/diffs/commits")) {
        expect(Object.fromEntries(searchParams)).toMatchObject({
          baseVersion: parent,
          targetVersion: sha,
          diffCommonCommit: "false",
        });
        return Response.json({
          allChangesIncluded: true,
          changes: [{ changeType: "edit", item: { path: "/a.ts" } }],
        });
      }
      if (root && pathname.endsWith(`/commits/${sha}/changes`))
        return Response.json({
          changes: [{ changeType: "add", item: { path: "/a.ts" } }],
        });
      if (pathname.endsWith("/items")) {
        const version = searchParams.get("versionDescriptor.version");
        reads.push(version);
        return Response.json({
          content: version === parent ? "before\n" : "after\n",
        });
      }
      throw new Error(`Unexpected fixture read: ${pathname}`);
    });
    await client.summarisePull(azure, 7, signal(), { commit: sha });
    expect(reads.sort()).toEqual((root ? [sha] : [sha, parent]).sort());
    expect(summariseFile.mock.lastCall?.[1].patch).toContain("+after");
    if (!root)
      expect(summariseFile.mock.lastCall?.[1].patch).toContain("-before");
  },
);
