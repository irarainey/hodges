import type { ReviewProgress } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import {
  fileReport,
  fixture,
  gate,
  repo,
  signal,
} from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it("counts concurrent reviewers of one file and moves a waiting call into a free slot", async () => {
  const hold = gate();
  const f = fixture(1, 80, async () => {
    await hold.promise;
    return fileReport;
  });
  const calls: ReviewProgress[] = [];
  const pending = f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    "lead,second,third",
    undefined,
    { concurrency: 2 },
    (event) => {
      if (event.kind === "model-calls") calls.push(event);
    },
  );
  try {
    await vi.waitFor(() =>
      expect(calls.at(-1)).toMatchObject({ running: 2, queued: 1 }),
    );
    expect(f.summariseFile).toHaveBeenCalledTimes(2);
    await f.client.setReviewConcurrency(3);
    await vi.waitFor(() =>
      expect(calls.at(-1)).toMatchObject({ running: 3, queued: 0 }),
    );
    expect(f.summariseFile).toHaveBeenCalledTimes(3);
  } finally {
    hold.resolve();
    await pending;
  }
  expect(calls.at(-1)).toMatchObject({ running: 0, queued: 0 });
});

it("runs queue reviews with bounded parallelism and regenerates only the final synthesis on a warm large PR", async () => {
  let active = 0,
    peak = 0;
  const f = fixture(20, 24_000, async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return fileReport;
  });
  await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    { concurrency: 5 },
    vi.fn(),
  );
  expect(peak).toBe(5);
  // Read metadata on open, after listing, and before saving the review.
  expect(f.reads.filter((p) => p.endsWith("/pulls/1"))).toHaveLength(3);
  expect(f.reads).toHaveLength(5);
  expect(f.summarisePull).toHaveBeenCalledOnce();
  expect(f.summarisePull.mock.calls[0][1].coverage.digest).toBeDefined();
  expect(f.summariseFile).toHaveBeenCalledTimes(20);
  f.summarisePull.mockClear();
  await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    undefined,
    vi.fn(),
  );
  expect(f.summariseFile).toHaveBeenCalledTimes(20);
  expect(f.summarisePull.mock.calls.map(([, e]) => e.scope)).toEqual([
    "whole PR",
  ]);
});

it.each([300, 1500])(
  "groups all %i file reviews before one bounded final assessment on a cold PR",
  async (count) => {
    const f = fixture(count, 80);
    const result = await f.client.summarisePull(repo, 1, signal());
    expect(f.summariseFile).toHaveBeenCalledTimes(count);
    expect(f.summarisePull).toHaveBeenCalledOnce();
    const evidence = f.summarisePull.mock.calls[0][1];
    const grouped = f.combineOverviewGroup.mock.calls.flatMap(([, inputs]) =>
      inputs.filter((input) => "severity" in input).map((input) => input.path),
    );
    expect(grouped.sort()).toEqual(
      Array.from({ length: count }, (_, i) => `f${i}.ts`).sort(),
    );
    expect(evidence.groupOutcomes?.length).toBeGreaterThan(0);
    expect(evidence.coverage.digest?.omittedFileDetails).toBe(
      count - evidence.changes.length,
    );
    expect(result.coverage).toMatchObject({
      reviewed: count,
      listed: count,
      groupedFiles: count,
    });
    expect.assert(!("findings" in result));
    expect(result.fileReviews).toHaveLength(count);
    const included = new Set(evidence.changes.map((row) => row.path));
    const omitted = result.fileReviews?.find((row) => !included.has(row.path));
    expect(omitted?.report).toEqual({
      ...fileReport,
      reviewedHead: result.headCommit,
      reviewedAt: expect.any(Number),
    });
  },
);

it("uses newly available slots for pending files without waiting for the first file to finish", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = fixture(5, 80, async () => {
    await gate;
    return fileReport;
  });
  await f.client.setReviewConcurrency(1);
  const reviewing = f.client.summarisePull(repo, 1, signal());
  try {
    await vi.waitFor(() => expect(f.summariseFile).toHaveBeenCalledTimes(1));
    await f.client.setReviewConcurrency(3);
    await vi.waitFor(() => expect(f.summariseFile).toHaveBeenCalledTimes(3));
  } finally {
    release();
    await reviewing;
  }
  expect(f.summariseFile).toHaveBeenCalledTimes(5);
  expect((await reviewing).coverage?.reviewed).toBe(5);
});

it("applies a lower limit mid-review and cancels queued work without publishing a PR", async () => {
  const release: (() => void)[] = [];
  const f = fixture(8, 80, async (_, __, lifetime) => {
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(lifetime.reason);
      lifetime.addEventListener("abort", abort, { once: true });
      release.push(() => {
        lifetime.removeEventListener("abort", abort);
        resolve();
      });
    });
    return fileReport;
  });
  const request = new AbortController();
  const reviewing = f.client.summarisePull(
    repo,
    1,
    request.signal,
    undefined,
    undefined,
    undefined,
    { concurrency: 2 },
    vi.fn(),
  );
  const rejected = expect(reviewing).rejects.toThrow();
  try {
    await vi.waitFor(() => expect(release).toHaveLength(2));
    await f.client.setReviewConcurrency(1);
    release[0]();
    release[1]();
    await vi.waitFor(() => expect(release).toHaveLength(3));
  } finally {
    request.abort();
  }
  await rejected;
  expect(f.summarisePull).not.toHaveBeenCalled();
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeUndefined();
  expect(f.summariseFile).toHaveBeenCalledTimes(3);
});

it("keeps the session's saved limit when the review request omits it", async () => {
  let active = 0;
  let peak = 0;
  const f = fixture(8, 80, async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return fileReport;
  });
  await f.client.setReviewConcurrency(8);
  const result = await f.client.summarisePull(repo, 1, signal());
  expect(result.coverage?.reviewed).toBe(8);
  expect(peak).toBe(8);
});
