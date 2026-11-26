import { expect, it, vi } from "vitest";
import type { PullDetails } from "../src/pull-details";
import {
  type ChangeEvidence,
  type PullEvidence,
  synthesisePull,
} from "../src/pull-synthesis";

const review = {
  summary: "The writer now returns an ID.",
  level: "risky",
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
  ).toEqual(changes);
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
});
