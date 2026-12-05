import { expect, it, onTestFinished, vi } from "vitest";
import { readPullPage } from "../../src/pulls/list/read-page";
import { fixtureScores } from "../fixtures/risk-scores";

it("offers the file rating on selection only for the current readable reviewed head", async () => {
  const reviewedHead = "a".repeat(40);
  let head = reviewedHead,
    allowed = true;
  const grant = {
    url: "https://github.com/example/demo",
    auth: "github",
  } as const;
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const path = new URL(String(address)).pathname;
      if (path.endsWith("/pulls"))
        return Response.json([
          {
            number: 7,
            title: "PR",
            head: { sha: head, ref: "topic" },
            base: { sha: "b".repeat(40), ref: "main" },
          },
        ]);
      if (path.endsWith(`/git/commits/${reviewedHead}`))
        return allowed
          ? Response.json({ sha: reviewedHead })
          : new Response(null, { status: 403 });
      throw new Error("Unexpected read");
    });
  onTestFinished(() => spy.mockRestore());
  const page = async () =>
    (
      await readPullPage(grant, { mode: "github", token: "fixture" }, 1, {
        compare: false,
        rating: () => ({
          reviewedHead,
          scores: fixtureScores(0),
          level: "ok",
          summary: "Overview.",
          coverage: {
            listed: 1,
            reviewed: 1,
            contextualFiles: 1,
            partialDiffs: 0,
            listTruncated: false,
          },
          fileReviewLevel: "risky",
        }),
      })
    ).items[0];
  expect(await page()).toMatchObject({
    reviewLevel: "ok",
    fileReviewLevel: "risky",
  });
  allowed = false;
  expect((await page()).fileReviewLevel).toBeUndefined();
  allowed = true;
  head = "c".repeat(40);
  expect((await page()).fileReviewLevel).toBeUndefined();
});

it("compares Azure reviews to the latest source iteration, never to lagging merge metadata or a missing commit review", async () => {
  const reviewedHead = "a".repeat(40);
  const mergeHead = "b".repeat(40);
  const id = "00000000-0000-0000-0000-000000000075";
  const grant = {
    url: "https://dev.azure.com/org/project/_git/demo",
    auth: "token",
    token: "repo-token",
  } as const;
  const row = {
    pullRequestId: 7,
    title: "PR",
    sourceRefName: "topic",
    targetRefName: "main",
    lastMergeSourceCommit: {
      commitId: mergeHead,
      committer: { date: "2026-03-01T10:00:00Z" },
    },
    supportsIterations: true,
  };
  let latest: string | undefined = reviewedHead;
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address) => {
      const path = new URL(String(address)).pathname;
      if (path.endsWith("/demo")) return Response.json({ id });
      if (path.endsWith("/pullrequests"))
        return Response.json({ value: [row] });
      if (path.endsWith("/7/iterations"))
        return latest
          ? Response.json({
              value: [
                {
                  id: 2,
                  sourceRefCommit: {
                    commitId: latest,
                    committer: { date: "2026-03-03T10:00:00Z" },
                  },
                },
                { id: 1, sourceRefCommit: { commitId: mergeHead } },
              ],
            })
          : new Response(null, { status: 403 });
      return new Response(null, { status: 403 });
    });
  onTestFinished(() => provider.mockRestore());
  const rating = () => ({
    reviewedHead,
    previous: true as const,
    level: "ok" as const,
    scores: fixtureScores(0),
    summary: "Saved review.",
  });
  const open = async (compare = false) =>
    (
      await readPullPage(grant, { mode: "github", token: "model-token" }, 1, {
        rating,
        compare,
      })
    ).items[0];
  expect((await open()).outdatedHead).toBeUndefined();
  expect((await open(true)).headCommittedAt).toBe(
    Date.parse("2026-03-03T10:00:00Z"),
  );
  latest = "c".repeat(40);
  expect(await open()).toMatchObject({
    headCommit: latest,
    outdatedHead: reviewedHead,
  });
  latest = undefined;
  expect((await open()).outdatedHead).toBeUndefined();
  expect((await open(true)).headCommittedAt).toBeUndefined();
  row.supportsIterations = false;
  expect(await open()).toMatchObject({
    headCommit: mergeHead,
    outdatedHead: reviewedHead,
  });
});
