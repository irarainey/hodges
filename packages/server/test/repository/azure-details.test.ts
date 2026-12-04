import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { createApp } from "../../src/app/app";
import {
  azure,
  connect,
  details,
  fileRequest,
  login,
  origin,
} from "../fixtures/repository";

afterEach(() => {
  vi.restoreAllMocks();
});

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
    const viewer = "12345678-1000-4000-8000-0123456789ab";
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
        case `${id}/pullrequests/7/reviewers`:
          return Response.json(
            {
              value: [
                { id: viewer, vote: 5 },
                { id: "peer", vote: 10 },
                { id: "team", isContainer: true, vote: 10 },
              ],
            },
            {
              headers: {
                "X-VSS-UserData": `${viewer.toUpperCase()}:private@example.test`,
              },
            },
          );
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
                  {
                    changeType: "delete",
                    item: { path: null },
                    originalPath: "/removed.ts",
                  },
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
      approvedByMe: true,
      approvalCount: 2,
      hasComments: supportsIterations,
      commentCount: supportsIterations ? 2 : 0,
      headCommit: after,
      revision: JSON.stringify([after, supportsIterations ? before : "base"]),
      description: "",
      title: "Update files",
      commits: {
        items: [
          {
            id: "second",
            message: "Next",
            committedAt: Date.parse("2026-01-02T12:00:00Z"),
          },
          {
            id: "first",
            message: "Start",
            committedAt: Date.parse("2026-01-01T12:00:00Z"),
          },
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
