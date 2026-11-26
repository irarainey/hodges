import { expect, it, vi } from "vitest";
import type { PullDetails } from "../src/pull-details";
import {
  type ChangeEvidence,
  type PullEvidence,
  synthesisePull,
} from "../src/pull-synthesis";
import { ReviewCache } from "../src/review-cache";
import { fixtureScores } from "./risk-fixture";

const review = {
  summary: "The writer now returns an ID.",
  level: "risky",
  scores: {
    ...fixtureScores(null),
    architecture: { score: 3, reason: "The return type changed." },
  },
  rationale: "Check the reader.",
} as const;
const details: PullDetails = {
  title: "Update record format",
  description: "No behaviour change intended.",
  commits: {
    items: [{ id: "1", message: "Use record IDs" }],
    truncated: false,
  },
  files: { items: [], truncated: true },
};

it("synthesises every group, including a late file, and distinguishes unavailable from partial code evidence", async () => {
  const changes: ChangeEvidence[] = [
    "writer.ts",
    "reader.ts",
    "reader.test.ts",
  ].map((path, i) => ({
    path,
    status: "modified",
    patch: `+${path}\n${"a".repeat(22_000)}`,
    partial: i === 1,
    review,
  }));
  changes.push({
    path: "asset.bin",
    status: "added",
    unavailable: "No text diff",
  });

  const assess = vi.fn(async (evidence: PullEvidence) => ({
    ...review,
    summary: evidence.changes
      .map((row) => ("path" in row ? row.path : row.groupReview.summary))
      .join(", "),
  }));
  const result = await synthesisePull(
    details,
    changes,
    assess,
    new AbortController().signal,
  );
  const rounds = assess.mock.calls.map(([data]) => data);
  expect(
    rounds
      .filter((round) => round.scope === "group")
      .flatMap((round) => round.changes),
  ).toEqual(
    changes.map((change) =>
      "review" in change
        ? {
            ...change,
            review: {
              summary: review.summary,
              rationale: review.rationale,
              scores: review.scores,
            },
          }
        : change,
    ),
  );
  expect(rounds.at(-1)).toMatchObject({
    scope: "whole PR",
    partial: true,
    description: details.description,
    commits: ["Use record IDs"],
    changes: [
      { groupReview: { summary: "writer.ts, reader.ts" } },
      { groupReview: { summary: "reader.test.ts, asset.bin" } },
    ],
  });
  expect(result.coverage).toEqual({
    listed: 4,
    reviewed: 3,
    partialDiffs: 1,
    listTruncated: true,
  });
  for (const finding of rounds.at(-1)?.changes ?? []) {
    expect(finding).toHaveProperty("groupReview.scores", review.scores);
    expect(finding).not.toHaveProperty("groupReview.level");
  }
});

it("reuses exact warm group evidence across heads, never the final assessment", async () => {
  const cache = new ReviewCache();
  const changes: Extract<ChangeEvidence, { review: unknown }>[] = [
    "reader.ts",
    "writer.ts",
  ].map((path) => ({
    path,
    status: "modified",
    patch: "x".repeat(24_000),
    partial: false,
    review,
  }));
  const assess = vi.fn(async (_: PullEvidence) => review);
  const hits = vi.fn();
  const run = async (revision: string, metadata = details, model?: string) => {
    assess.mockClear();
    hits.mockClear();
    const pr = { ...metadata, revision };
    const { groups } = cache.beginPull("repo", 1, pr, model);
    await synthesisePull(
      pr,
      changes,
      assess,
      new AbortController().signal,
      groups,
      hits,
    );
    return assess.mock.calls.map(([evidence]) => evidence.scope);
  };
  const cold = ["group", "group", "whole PR"];
  expect(await run("old")).toEqual(cold);
  expect(await run("new")).toEqual(["whole PR"]);
  expect(assess.mock.calls[0][0].changes[0]).not.toHaveProperty(
    "groupReview.level",
  );
  expect(hits).toHaveBeenCalledTimes(2);
  changes[1].patch = "y".repeat(24_000);
  expect(await run("new")).toEqual(["group", "whole PR"]);
  changes[0] = {
    ...changes[0],
    review: { ...review, summary: "A refreshed review." },
  };
  expect(await run("new")).toEqual(["group", "whole PR"]);
  changes[1].partial = true;
  expect(await run("new")).toEqual(cold); // Coverage is part of every group's input.
  expect(await run("new", { ...details, title: "Different intent" })).toEqual(
    cold,
  );
  expect(await run("new", details, "different-model")).toEqual(cold);
});

it("does not cache a group whose assessment was cancelled", async () => {
  const cache = new ReviewCache();
  const pr = { ...details, revision: "tip" };
  const { groups } = cache.beginPull("repo", 1, pr);
  const controller = new AbortController();
  const changes = ["a", "b"].map((path) => ({
    path,
    status: "added",
    patch: "x".repeat(24_000),
    partial: false,
    review,
  }));
  await expect(
    synthesisePull(
      pr,
      changes,
      async () => {
        controller.abort();
        return review;
      },
      controller.signal,
      groups,
    ),
  ).rejects.toThrow();
  const assess = vi.fn(async (_: PullEvidence) => review);
  await synthesisePull(
    pr,
    changes,
    assess,
    new AbortController().signal,
    groups,
  );
  expect(assess.mock.calls.map(([evidence]) => evidence.scope)).toEqual([
    "group",
    "group",
    "whole PR",
  ]);
});
