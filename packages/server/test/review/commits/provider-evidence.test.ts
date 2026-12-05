import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import { azure, github } from "../../fixtures/repository";
import { fixture, parent, sha, signal } from "./fixture";

afterEach(() => vi.restoreAllMocks());

it("reviews listed GitHub commits against their parents without replacing PR or head evidence", async () => {
  const { client, summariseFile, summarisePull } = fixture(github);
  const tip = {
    level: "medium",
    scores: {
      ...fixtureScores(null),
      correctness: {
        score: 2,
        reason: "The import now requires a manual retry.",
      },
    },
    summary:
      "Interrupted imports must be retried.\n\nThe writer retains a copy for replay.",
  } as const;
  const original = {
    level: "dangerous",
    scores: {
      ...fixtureScores(null),
      correctness: {
        score: 4,
        reason: "Interrupted imports discard the only copy.",
      },
    },
    summary:
      "Interrupted imports lose records.\n\nThe original writer removes the input before saving it.",
  } as const;
  const commitPatch = "@@ -1 +1 @@\n-keepInput();\n+discardInput();";
  summariseFile.mockImplementation(async (_, change) => ({
    ...(change.patch === "+PR tip" ? tip : original),
    findings:
      change.patch === commitPatch
        ? [
            {
              area: "correctness",
              kind: "loss",
              side: "after",
              startLine: 1,
              endLine: 1,
              comment: "Interrupted imports discard the only copy.",
            },
          ]
        : [],
  }));
  summarisePull.mockResolvedValue(original);
  const commitReads = vi.fn();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const { pathname, searchParams } = new URL(String(address));
    if (pathname.endsWith("/pulls/7"))
      return Response.json({
        number: 7,
        title: "Whole PR title",
        body: "Other PR context",
        head: { sha },
        base: { sha: "base" },
      });
    if (pathname.endsWith("/pulls/7/commits"))
      return searchParams.get("page") === "2"
        ? Response.json([
            { sha: parent, commit: { message: "Obsolete dangerous change" } },
          ])
        : Response.json([{ sha, commit: { message: "Only this commit" } }], {
            headers: { link: '<ignored>; rel="next"' },
          });
    const row = { filename: "one.ts", status: "modified", patch: "+PR tip" };
    if (pathname.endsWith("/pulls/7/files")) return Response.json([row]);
    if (pathname.endsWith(`/git/commits/${sha}`)) return Response.json({ sha });
    if (pathname.endsWith(`/commits/${parent}`))
      return Response.json({
        sha: parent,
        commit: { message: "Obsolete dangerous change" },
        files: [{ ...row, patch: "+earlier change" }],
      });
    if (pathname.endsWith(`/commits/${sha}`)) {
      const page = searchParams.get("page");
      commitReads(page);
      return page === "1"
        ? Response.json(
            {
              sha,
              commit: { message: "Only this commit" },
              files: [{ ...row, patch: commitPatch }],
            },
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
    headCommit: sha,
    level: "medium",
    scores: tip.scores,
  });
  const { cached } = await client.getPullDetails(github, 7);
  expect(cached?.pull?.level).toBe("medium");
  expect(commitReads).not.toHaveBeenCalled();

  for (const commit of ["", "main"])
    await expect(
      client.summarisePull(github, 7, signal(), { commit }),
    ).rejects.toThrow(/commit/);
  await expect(
    client.summarisePull(github, 7, signal(), { commit: "c".repeat(40) }),
  ).rejects.toThrow("not listed on the pull request");
  expect(summarisePull).toHaveBeenCalledTimes(1);
  expect(commitReads).not.toHaveBeenCalled();
  const result = await client.summarisePull(github, 7, signal(), {
    commit: sha,
  });
  expect(result).toMatchObject({
    revision: sha,
    level: "dangerous",
    coverage: { reviewed: 1, listed: 1, excludedFiles: 1 },
  });
  expect(summariseFile.mock.lastCall?.[1]).toMatchObject({
    patch: commitPatch,
    findingCheck: { draft: { level: "dangerous" } },
  });
  expect(summarisePull.mock.lastCall?.slice(1)).toEqual([
    expect.objectContaining({
      scope: "commit",
      highestFileScore: 4,
      commitMinimum: {
        path: "one.ts",
        score: 4,
        excerpt: commitPatch,
        finding: expect.objectContaining({
          side: "after",
          startLine: 1,
          kind: "loss",
        }),
      },
      description: "Only this commit",
      reviewedTip: { score: 2, summary: cached?.pull?.summary },
    }),
    expect.any(AbortSignal),
    undefined,
    "medium",
    undefined,
  ]);
  expect((await client.getPullDetails(github, 7)).cached).toMatchObject({
    ...cached,
    commits: [
      {
        id: sha,
        report: expect.objectContaining({
          summary: result.summary,
        }),
      },
    ],
    commitHistory: [{ id: sha, report: { level: "dangerous" } }],
  });
  expect(
    JSON.stringify(summarisePull.mock.calls.map((call) => call[1])),
  ).not.toContain("Obsolete dangerous change");
  summariseFile.mockResolvedValue({ ...tip, findings: [] });
  summarisePull.mockResolvedValue(tip);
  const earlier = await client.summarisePull(github, 7, signal(), {
    commit: parent,
  });
  expect(earlier).toMatchObject({ revision: parent, level: "medium" });
  expect(summariseFile.mock.lastCall?.[1].patch).toBe("+earlier change");
  expect(summarisePull.mock.lastCall?.[1].description).toBe(
    "Obsolete dangerous change",
  );
  expect(summarisePull.mock.lastCall?.[1]).not.toHaveProperty("reviewedTip");
  expect((await client.getPullDetails(github, 7)).cached).toMatchObject({
    pull: cached?.pull,
    commits: [{ id: sha, report: { level: "dangerous" } }],
    commitHistory: [
      { id: parent, report: { level: "medium" } },
      { id: sha, report: { level: "dangerous" } },
    ],
  });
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
        return Response.json({
          pullRequestId: 7,
          repository: { id },
          lastMergeSourceCommit: { commitId: "d".repeat(40) },
        });
      if (pathname.endsWith("/iterations"))
        return Response.json({
          value: [
            {
              id: 1,
              sourceRefCommit: { commitId: "d".repeat(40) },
              commonRefCommit: { commitId: parent },
            },
          ],
        });
      if (pathname.endsWith("/pullrequests/7/commits"))
        return searchParams.get("continuationToken") === "next"
          ? Response.json({ value: [{ commitId: sha, comment: "Commit" }] })
          : Response.json(
              { value: [] },
              { headers: { "x-ms-continuationtoken": "next" } },
            );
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
          changes: [
            { changeType: "edit", item: { path: "/a.ts" } },
            { changeType: "edit", item: { path: "/data.csv" } },
          ],
        });
      }
      if (root && pathname.endsWith(`/commits/${sha}/changes`))
        return Response.json({
          changes: [{ changeType: "add", item: { path: "/a.ts" } }],
        });
      if (pathname.endsWith("/items")) {
        expect(searchParams.get("path")).toBe("/a.ts");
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
    expect(summariseFile.mock.lastCall?.[1].fileContext).toBe(
      root ? undefined : "after\n",
    );
    if (!root)
      expect(summariseFile.mock.lastCall?.[1].patch).toContain("-before");
  },
);
