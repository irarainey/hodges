import type { ApiClient, PullReport } from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { createPullReviews } from "../src/review/pull-reviews";

const report: PullReport = {
  level: "unrated",
  summary: "Changed behaviour.",
  rationale: "Missing context.",
};

it("shares one in-flight PR assessment between the queue and details", async () => {
  let finish!: (value: PullReport) => void;
  const api = {
    summarisePull: vi.fn<ApiClient["summarisePull"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    ),
  };
  const reviews = createPullReviews(
    api,
    "repo",
    "review-model",
    vi.fn(),
    undefined,
    "short",
  );
  const pending = reviews.review(7);
  reviews.loadPage();
  await reviews.review(7);
  expect(reviews.states.get(7)?.phase).toBe("running");
  expect(api.summarisePull).toHaveBeenCalledExactlyOnceWith(
    "repo",
    7,
    expect.any(AbortSignal),
    undefined,
    "review-model",
    "short",
  );
  finish(report);
  await pending;
  expect(reviews.states.get(7)).toMatchObject({
    level: "unrated",
    report,
    phase: undefined,
  });
});

it("waits for file reviews without taking a synthesis slot, and never publishes after cancellation", async () => {
  let finish!: () => void;
  const prepare = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const api = { summarisePull: vi.fn(async () => report) };
  const generated = vi.fn();
  const reviews = createPullReviews(api, "repo", undefined, generated, prepare);
  const pending = reviews.review(7);
  expect(reviews.states.get(7)?.phase).toBe("files");
  expect(api.summarisePull).not.toHaveBeenCalled();
  reviews.cancel(7);
  finish();
  await pending;
  expect(api.summarisePull).not.toHaveBeenCalled();
  expect(generated).not.toHaveBeenCalled();
  const retry = reviews.review(7);
  finish();
  await retry;
  expect(api.summarisePull).toHaveBeenCalledOnce();
  expect(generated).toHaveBeenCalledWith(report, 7);
});

it("keeps the last rating on failure or cancellation and ignores a cancelled result", async () => {
  let finish!: (value: PullReport) => void;
  const api = {
    summarisePull: vi
      .fn<ApiClient["summarisePull"]>()
      .mockRejectedValueOnce(new Error("Offline"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      ),
  };
  const generated = vi.fn();
  const reviews = createPullReviews(api, "repo", undefined, generated);
  reviews.update(1, { level: "low" });
  await reviews.review(1);
  expect(reviews.states.get(1)).toMatchObject({
    level: "low",
    error: "Offline",
  });
  const retry = reviews.review(1);
  reviews.cancel(1);
  finish(report);
  await retry;
  expect(reviews.states.get(1)).toMatchObject({
    level: "low",
    error: undefined,
    phase: undefined,
  });
  expect(generated).not.toHaveBeenCalled();
});
