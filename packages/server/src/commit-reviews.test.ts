import { createHash } from "node:crypto";
import type { AnalysisEngine } from "@workspace/core/contracts";
import { StaleFileDiffError } from "@workspace/core/repositories";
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
  sessions.get(cookie)?.setGrant({ url, auth: "token", token: "fixture-read" });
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
  const client = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", `session=${cookie}`);
    return app.request(String(path), { ...init, headers });
  });
  return { client, summariseFile, summarisePull };
}

it("reviews only the GitHub head and reconciles its parent-relative changes without replacing PR evidence", async () => {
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
      return Response.json([
        { sha, commit: { message: "Only this commit" } },
        { sha: parent, commit: { message: "Obsolete dangerous change" } },
      ]);
    const row = { filename: "one.ts", status: "modified", patch: "+PR tip" };
    if (pathname.endsWith("/pulls/7/files")) return Response.json([row]);
    if (pathname.endsWith(`/git/commits/${sha}`)) return Response.json({ sha });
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

  for (const commit of ["", "main", parent, "c".repeat(40)])
    await expect(
      client.summarisePull(github, 7, signal(), { commit }),
    ).rejects.toThrow(/commit/);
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
});

it("uses the reviewed blob as context without putting it in the preview or reusing it after access or content changes", async () => {
  const { client, summariseFile, summarisePull } = fixture(github);
  const path = "limit.ts";
  const patch = "@@ -1 +1 @@\n-const limit = 5;\n+const limit = 3;";
  let text = "const limit = 3;\n\nexport const allowed = n => n <= limit;\n";
  let denied = false;
  let head = sha;
  const blob = () =>
    createHash("sha1")
      .update(`blob ${Buffer.byteLength(text)}\0${text}`)
      .digest("hex");
  const blobReads = vi.fn();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
    const { pathname } = new URL(String(address));
    if (pathname.endsWith("/pulls/7"))
      return Response.json({
        number: 7,
        title: "Limit",
        head: { sha: head },
        base: { sha: parent },
      });
    if (pathname.endsWith("/pulls/7/commits")) return Response.json([]);
    if (pathname.endsWith("/pulls/7/files"))
      return Response.json(
        head !== sha
          ? []
          : [
              { filename: path, status: "modified", patch, sha: blob() },
              {
                filename: "old.ts",
                status: "removed",
                patch: "@@ -1 +0,0 @@\n-export const old = 1;",
                sha: parent,
              },
            ],
      );
    if (pathname.endsWith(`/git/commits/${head}`))
      return denied
        ? new Response(null, { status: 403 })
        : Response.json({ sha: head });
    if (pathname.endsWith(`/git/blobs/${blob()}`)) {
      expect(new Headers(init?.headers).get("accept")).toBe(
        "application/vnd.github.raw+json",
      );
      blobReads();
      return denied ? new Response(null, { status: 403 }) : new Response(text);
    }
    throw new Error(`Unexpected fixture read: ${pathname}`);
  });
  const preview = await client.getFileChange(github, 7, path, signal());
  if (preview.kind !== "patch") throw Error("Expected a text patch");
  expect(preview).not.toHaveProperty("fileContext");
  expect(blobReads).not.toHaveBeenCalled();
  const selection = { path, fingerprint: preview.fingerprint };
  expect(
    await client.summarisePull(github, 7, signal(), selection),
  ).toMatchObject({ context: "whole-file" });
  expect(summariseFile.mock.lastCall?.[1]).toMatchObject({
    ...preview,
    fileContext: text,
  });
  const review = () => client.summarisePull(github, 7, signal());
  expect(await review()).toMatchObject({
    fileReviews: [
      expect.objectContaining({
        path,
        report: expect.objectContaining({ context: "whole-file" }),
      }),
      expect.objectContaining({
        path: "old.ts",
        report: expect.objectContaining({ context: "deleted" }),
      }),
    ],
  });
  expect(summarisePull.mock.lastCall?.[1].postChangeFiles).toEqual([
    { path, text },
  ]);
  expect(summariseFile).toHaveBeenCalledTimes(2);
  denied = true;
  const restored = await client.getPullDetails(github, 7);
  expect(restored.cached?.files.map((file) => file.path)).toEqual(["old.ts"]);
  expect(restored.cached?.pull).toBeUndefined();
  head = "c".repeat(40);
  expect((await client.getPullDetails(github, 7)).cached).toEqual({
    outdatedHead: sha,
    files: [],
  });
  head = sha;
  expect((await review()).coverage?.contextualFiles).toBeUndefined();
  expect(summarisePull.mock.lastCall?.[1]).not.toHaveProperty(
    "postChangeFiles",
  );
  expect(summariseFile).toHaveBeenCalledTimes(3);
  expect(summariseFile.mock.lastCall?.[1]).not.toHaveProperty("fileContext");
  denied = false;
  text += "// unchanged surrounding line\n";
  for (const progress of [undefined, vi.fn()])
    await expect(
      client.summarisePull(
        github,
        7,
        signal(),
        selection,
        undefined,
        undefined,
        undefined,
        progress,
      ),
    ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect((await review()).coverage?.contextualFiles).toBe(1);
  expect(summariseFile.mock.lastCall?.[1].fileContext).toBe(text);
  text += "x".repeat(30000);
  expect((await review()).coverage?.contextualFiles).toBeUndefined();
  expect(summariseFile.mock.lastCall?.[1]).not.toHaveProperty("fileContext");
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
          lastMergeSourceCommit: { commitId: sha },
        });
      if (pathname.endsWith("/iterations"))
        return Response.json({
          value: [
            {
              id: 1,
              sourceRefCommit: { commitId: sha },
              commonRefCommit: { commitId: parent },
            },
          ],
        });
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

it("skips excluded-only PRs and commits without a model call, even for files with text patches", async () => {
  const { client, summariseFile, summarisePull } = fixture(github);
  const files = [
    "icon.JPG",
    "icon.jpeg",
    "icon.png",
    "icon.gif",
    "icon.webp",
    "icon.SVG",
    "rows.csv",
    "rows.avro",
    "rows.parquet",
    "guide.pdf",
  ].map((filename) => ({
    filename,
    status: "added",
    patch: "+private fixture content",
  }));
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          title: "Assets",
          head: { sha },
          base: { sha: parent },
        });
      if (pathname.endsWith("/pulls/7/commits"))
        return Response.json([{ sha, commit: { message: "Assets" } }]);
      if (pathname.endsWith("/pulls/7/files")) return Response.json(files);
      if (pathname.endsWith(`/commits/${sha}`))
        return Response.json({ sha, commit: { message: "Assets" }, files });
      throw new Error(`Unexpected fixture read: ${pathname}`);
    });
  const details = await client.getPullDetails(github, 7);
  expect(details.files.items.map((f) => f.path)).toEqual(
    files.map((f) => f.filename),
  );
  for (const selection of [undefined, { commit: sha }]) {
    const progress = vi.fn();
    const result = await client.summarisePull(
      github,
      7,
      signal(),
      selection,
      undefined,
      undefined,
      { snapshot: details.snapshot },
      progress,
    );
    expect(result).toMatchObject({
      level: "unrated",
      coverage: { listed: 0, reviewed: 0, excludedFiles: files.length },
    });
    expect(progress.mock.calls.map(([event]) => event.kind)).toEqual([
      "files-listed",
    ]);
  }
  provider.mockClear();
  for (const { filename: path } of files)
    await expect(
      client.summarisePull(github, 7, signal(), {
        path,
        fingerprint: "f".repeat(64),
      }),
    ).rejects.toThrow("excluded from review");
  expect(provider).not.toHaveBeenCalled();
  expect(summariseFile).not.toHaveBeenCalled();
  expect(summarisePull).not.toHaveBeenCalled();
});
