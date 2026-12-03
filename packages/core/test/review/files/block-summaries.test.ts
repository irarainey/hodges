import { expect, it, vi } from "vitest";
import { combineBlockSummaries } from "../../../src/review/files/block-summaries";
import { SessionReviewSlots } from "../../../src/review/scheduler";

it.each([
  [32, 1],
  [41, 3],
])(
  "combines all %i concise block summaries in source order using %i calls",
  async (count, calls) => {
    const summaries = Array.from(
      { length: count },
      (_, i) => `Block ${i + 1}: the reader now keeps the record ID.`,
    );
    const combine = vi.fn(async (group: string[]) => ({
      summary: group.join(" "),
    }));
    const result = await combineBlockSummaries(
      summaries,
      new SessionReviewSlots(),
      new AbortController().signal,
      undefined,
      undefined,
      combine,
    );
    expect(combine).toHaveBeenCalledTimes(calls);
    expect(result.summary).toBe(summaries.join(" "));
  },
);

it("bounds long groups by encoded size and reuses only successful merges with identical inputs on retry", async () => {
  const summaries = Array.from(
    { length: 9 },
    (_, i) => `${i}: ${"🍃".repeat(1400)}`,
  );
  const checkpoint = new Map<string, { summary: string }>();
  const run = (combine: (group: string[]) => Promise<{ summary: string }>) =>
    combineBlockSummaries(
      summaries,
      new SessionReviewSlots(),
      new AbortController().signal,
      "model",
      checkpoint,
      combine,
    );
  const merge = (group: string[]) => ({
    summary: group.map((text) => text.split(":")[0]).join(","),
  });
  const first = vi.fn(async (group: string[]) => {
    if (group[0] === "0,1,2,3") throw Error("Final pass failed");
    return merge(group);
  });
  await expect(run(first)).rejects.toThrow("Final pass failed");
  expect(first.mock.calls.map(([group]) => group.length)).toEqual([4, 4, 3]);
  // A block that required fresh related-source verification may change.
  summaries[0] = summaries[0].replace("0:", "new:");
  const retry = vi.fn(async (group: string[]) => merge(group));
  await expect(run(retry)).resolves.toMatchObject({
    summary: "new,1,2,3,4,5,6,7,8",
  });
  expect(retry.mock.calls.map(([group]) => group.length)).toEqual([4, 3]);
});
