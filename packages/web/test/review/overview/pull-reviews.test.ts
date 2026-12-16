import type {
  ApiClient,
  FileReport,
  PullReport,
} from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { fixtureScores } from "../../../../core/test/fixtures/risk-scores";
import { reviewActivity } from "../../../src/api/summary-queue";
import { reviewActivityLabel } from "../../../src/review/overview/activity-label";
import {
  createPullReviews,
  currentDescriptionStatus,
  descriptionProgressLabel,
  missingDescriptionReason,
} from "../../../src/review/overview/pull-reviews";

const report: PullReport = {
  level: "unrated",
  scores: fixtureScores(null),
  summary: "Changed behaviour.\n\nThe caller is not shown.",
};

it("describes overlapping reviews in one sentence without counting files twice", () => {
  expect(reviewActivityLabel({ phase: "files" }, "running")).toBe(
    "Hodges is updating the PR overview…",
  );
  expect(
    reviewActivityLabel({ phase: "description" }, "running", "running"),
  ).toBe(
    "Hodges is reviewing files, reviewing a commit, and checking the PR title and description…",
  );
});

it("distinguishes queued work from running reviews and clears the label when idle", () => {
  expect(reviewActivityLabel({ phase: "running" }, undefined, "queued")).toBe(
    "Hodges is preparing the PR overview and waiting to review a commit…",
  );
  expect(reviewActivityLabel(undefined, undefined, "running")).toBe(
    "Hodges is reviewing a commit…",
  );
  expect(reviewActivityLabel(undefined)).toBeUndefined();
});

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
    "short",
  );
  const pending = reviews.review(7);
  reviews.loadPage();
  await reviews.review(7);
  expect(reviews.states.get(7)?.phase).toBe("files");
  expect(api.summarisePull).toHaveBeenCalledExactlyOnceWith(
    "repo",
    7,
    expect.any(AbortSignal),
    undefined,
    "review-model",
    "short",
    { fresh: true },
    expect.any(Function),
  );
  finish(report);
  await pending;
  expect(reviews.states.get(7)).toMatchObject({
    level: "unrated",
    report,
    phase: undefined,
  });
});

it("tracks host file progress and ignores events arriving after cancellation", async () => {
  let finish!: (value: PullReport) => void;
  const api = {
    summarisePull: vi.fn<ApiClient["summarisePull"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    ),
  };
  const generated = vi.fn();
  const reviews = createPullReviews(api, "repo", undefined, generated);
  const pending = reviews.review(7);
  expect(reviews.states.get(7)?.phase).toBe("files");
  const descriptionProgress = (key = "original") =>
    descriptionProgressLabel(reviews.states.get(7), key, "MR");
  expect(descriptionProgress()).toBe("Waiting for file reviews…");
  const progress = api.summarisePull.mock.calls[0][7];
  if (!progress) throw new Error("Expected a progress listener");
  progress({ kind: "files-listed", total: 4 });
  progress({ kind: "file-start", path: "a.ts" });
  progress({
    kind: "file-start",
    path: "a.ts",
    chunk: { completed: 1, total: 2 },
  });
  progress({ kind: "model-calls", running: 3, queued: 2 });
  expect(reviewActivity.value).toEqual({
    running: 1,
    callsRunning: 3,
    filesRunning: 1,
    filesQueued: 3,
    callsQueued: 2,
  });
  expect(reviews.states.get(7)?.files?.has("a.ts")).toBe(true);
  const count = () => reviews.states.get(7)?.fileCount;
  expect(count()).toEqual({ checked: 0, total: 4 });
  progress({ kind: "file-unavailable", path: "binary.bin" });
  const file: FileReport = {
    level: report.level,
    scores: report.scores,
    summary: report.summary,
    findings: [],
  };
  progress({
    kind: "file-done",
    file: { path: "cached.ts", fingerprint: "cached", report: file },
    reused: true,
  });
  expect(count()).toEqual({ checked: 2, total: 4, reused: 1 });
  expect(reviewActivity.value).toMatchObject({
    filesRunning: 1,
    filesQueued: 1,
  });
  progress({
    kind: "file-error",
    path: "failed.ts",
    message: "Review failed.",
  });
  progress({
    kind: "file-done",
    file: { path: "a.ts", fingerprint: "new", report: file },
  });
  expect(count()).toEqual({ checked: 4, total: 4, reused: 1, reviewed: 1 });
  expect(reviewActivity.value).toMatchObject({
    filesRunning: 0,
    filesQueued: 0,
  });
  progress({ kind: "checking-description", key: "original" });
  expect(descriptionProgress()).toBe("Checking the MR title and description…");
  expect(descriptionProgress("edited")).toBeUndefined();
  expect(
    currentDescriptionStatus(reviews.states.get(7), "original"),
  ).toBeUndefined();
  expect(
    currentDescriptionStatus(reviews.states.get(7), "edited"),
  ).toBeUndefined();
  progress({
    kind: "synthesis",
    descriptionCheck: { key: "original", verdict: "Clear" },
  });
  expect(reviews.states.get(7)?.phase).toBe("running");
  expect(descriptionProgress()).toBeUndefined();
  expect(currentDescriptionStatus(reviews.states.get(7), "original")).toBe(
    "Clear",
  );
  progress({
    kind: "synthesis",
    groups: { completed: 1, total: 3 },
  });
  const grouping = reviews.states.get(7);
  expect(currentDescriptionStatus(grouping, "original")).toBe("Clear");
  expect(reviewActivityLabel(grouping)).toContain("1 of 3 groups ready");
  progress({ kind: "synthesis", groups: { completed: 3, total: 3 } });
  expect(reviews.states.get(7)?.writingSince).toBeUndefined();
  expect(reviewActivityLabel(reviews.states.get(7))).toContain(
    "preparing the final PR overview",
  );
  progress({ kind: "synthesis", writing: true });
  expect(reviews.states.get(7)?.writingSince).toEqual(expect.any(Number));
  expect(reviewActivityLabel(reviews.states.get(7))).toContain(
    "writing the final PR overview (3 of 3 groups ready; 4 of 4 files checked: 1 reused, 1 newly reviewed, 2 not reviewed)",
  );
  expect(grouping?.report).toBeUndefined();
  reviews.cancel(7);
  expect(reviews.states.get(7)?.overviewGroups).toBeUndefined();
  expect(reviews.states.get(7)?.writingSince).toBeUndefined();
  expect(descriptionProgress()).toBeUndefined();
  expect(reviews.states.get(7)?.report).toBeUndefined();
  expect(
    currentDescriptionStatus(reviews.states.get(7), "original"),
  ).toBeUndefined();
  progress({ kind: "file-start", path: "late.ts" });
  progress({ kind: "model-calls", running: 1, queued: 3 });
  expect(reviewActivity.value).toEqual({
    running: 0,
    callsRunning: 0,
    filesRunning: 0,
    filesQueued: 0,
    callsQueued: 0,
  });
  expect(reviews.states.get(7)?.files).toBeUndefined();
  finish(report);
  await pending;
  expect(api.summarisePull).toHaveBeenCalledOnce();
  expect(generated).not.toHaveBeenCalled();
  const retry = reviews.review(7);
  finish(report);
  await retry;
  expect(api.summarisePull).toHaveBeenCalledTimes(2);
  expect(generated).toHaveBeenCalledWith(report, 7, "whole");
});

it("shows a saved verdict only for the reviewed revision and wording", () => {
  const checked = {
    ...report,
    descriptionCheck: { key: "original", verdict: "Misleading" as const },
  };
  expect(currentDescriptionStatus({ report: checked }, "original")).toBe(
    "Misleading",
  );
  expect(currentDescriptionStatus({ report: checked }, "edited")).toBe(
    "Not checked",
  );
  expect(
    currentDescriptionStatus(
      { report: { ...checked, previous: true } },
      "original",
    ),
  ).toBe("Misleading");
  expect(
    currentDescriptionStatus(
      { report: checked, outdatedHead: "old" },
      "original",
    ),
  ).toBe("Not checked");
  expect(currentDescriptionStatus({ report }, "original")).toBe("Not checked");
  expect(currentDescriptionStatus(undefined, "original")).toBeUndefined();
  expect(missingDescriptionReason({ report: checked }, "edited")).toContain(
    "title or description has changed",
  );
  expect(
    missingDescriptionReason(
      { report: checked, outdatedHead: "old" },
      "edited",
    ),
  ).toContain("new commits");
  expect(
    missingDescriptionReason(
      { report: { ...checked, previous: true } },
      "original",
    ),
  ).toContain("review settings");
  for (const timedOut of [true, undefined] as const)
    expect(
      currentDescriptionStatus(
        {
          report: {
            ...report,
            descriptionCheck: { key: "original", verdict: null, timedOut },
          },
        },
        "original",
      ),
    ).toBe(timedOut ? "Timed out" : "Unavailable");
});

it("keeps the rating clear on failure or cancellation and ignores a cancelled result", async () => {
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
    level: undefined,
    error: "Offline",
  });
  const retry = reviews.review(1);
  reviews.cancel(1);
  finish(report);
  await retry;
  expect(reviews.states.get(1)).toMatchObject({
    level: undefined,
    error: undefined,
    phase: undefined,
  });
  expect(generated).not.toHaveBeenCalled();
});
