import type { ReviewProgress } from "@workspace/core/contracts";
import { ReviewFormatError } from "@workspace/core/pull-report";
import { RepositoryAccessError } from "@workspace/core/repositories";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import {
  clearWording,
  fileReport,
  fixture,
  gate,
  repo,
  signal,
} from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it("does not restore a review that finishes after clearing data, and reviews the same files afresh", async () => {
  const file = gate();
  const f = fixture(1, 80, async () => {
    await file.promise;
    return fileReport;
  });
  const running = f.client.summarisePull(repo, 1, signal());
  const interrupted = expect(running).rejects.toThrow();
  try {
    await vi.waitFor(() => expect(f.summariseFile).toHaveBeenCalledOnce());
    await f.client.clearReviewData();
  } finally {
    file.resolve();
  }
  await interrupted;
  expect((await f.client.getPullDetails(repo, 1)).cached).toBeUndefined();
  await f.client.summarisePull(repo, 1, signal());
  expect(f.summariseFile).toHaveBeenCalledTimes(2);
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeDefined();
});

it("streams a finished file, not a failure, and restores the timeout notice with the review", async () => {
  const timeout = new DOMException("Deadline expired", "TimeoutError");
  const f = fixture(
    1,
    80,
    async (_, __, ___, model) => {
      if (model === "lead") throw timeout;
      return { ...fileReport, model };
    },
    undefined,
    async (_, __, ___, model, _guidance, drafts) => {
      if (model === "lead") throw timeout;
      if (!drafts)
        return model === "second"
          ? clearWording
          : {
              verdict: "Misleading",
              explanation: {
                reason: "The text omits the effect on pending jobs.",
              },
            };
      expect(drafts).toMatchObject([
        clearWording,
        {
          verdict: "Misleading",
          explanation: { reason: "The text omits the effect on pending jobs." },
        },
      ]);
      return clearWording;
    },
  );
  f.describe("Change how interrupted jobs restart.");
  const profile = "lead,second,third";
  const panelCoverage = { used: 2, selected: 3, reason: "timeout" };
  const fileMetadata = {
    usedModels: ["second", "third"],
    reviewedAt: expect.any(Number),
    panelCoverage,
  };
  const events: ReviewProgress[] = [];
  const result = await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    profile,
    undefined,
    {},
    (event) => events.push(event),
  );
  expect(result).toMatchObject({
    reviewedAt: expect.any(Number),
    descriptionCheck: { ...clearWording, panelCoverage },
  });
  expect(events.filter(({ kind }) => kind === "file-error")).toHaveLength(0);
  expect(events.filter(({ kind }) => kind === "file-done")).toMatchObject([
    { file: { report: fileMetadata } },
  ]);
  expect(
    (await f.client.getPullDetails(repo, 1, profile)).cached,
  ).toMatchObject({
    files: [{ report: fileMetadata }],
    pull: {
      reviewedAt: result.reviewedAt,
      descriptionCheck: { ...clearWording, panelCoverage },
    },
  });
});

it("passes missing queue access to the browser as a reconnect action", async () => {
  const f = fixture(1, 80);
  await f.client.removeRepository(repo);
  await expect(f.client.listPullRequests(repo, 1)).rejects.toBeInstanceOf(
    RepositoryAccessError,
  );
});

it("publishes only the finished file when the last retry returns a readable review", async () => {
  let attempts = 0;
  const f = fixture(1, 80, async () => {
    if (++attempts < 4) throw new ReviewFormatError("Private correction.");
    return fileReport;
  });
  const events: ReviewProgress[] = [];
  const result = await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    undefined,
    {},
    (e) => events.push(e),
  );
  expect(result.coverage?.reviewed).toBe(1);
  expect(
    events.filter((e) => e.kind.startsWith("file-")).map((e) => e.kind),
  ).toEqual(["file-start", "file-done"]);
});

it("shows a recovery message only after the last unreadable response", async () => {
  const f = fixture(1, 80, async () => {
    throw new ReviewFormatError("Private correction.", "missing-scorecard");
  });
  const events: ReviewProgress[] = [];
  const message =
    "The review is missing its scorecard. Hodges used all 3 automatic retries. Try the review again.";
  await expect(
    f.client.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      {},
      (e) => {
        if (e.kind === "file-error")
          expect(f.summariseFile).toHaveBeenCalledTimes(4);
        events.push(e);
      },
    ),
  ).rejects.toThrow(message);
  expect(events).toContainEqual(
    expect.objectContaining({ kind: "file-error", message }),
  );
  expect(f.summarisePull).not.toHaveBeenCalled();
});

it("keeps reviewing after an exhausted file-format retry and reuses only successes on a later review", async () => {
  let fail = true;
  const f = fixture(4, 24_000, async (_, change) => {
    if (fail && change.path === "f1.ts")
      throw new ReviewFormatError("Private correction.");
    return fileReport;
  });
  const events: ReviewProgress[] = [];
  const result = await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    { concurrency: 1 },
    (event) => events.push(event),
  );
  expect(events.filter((e) => e.kind === "file-error")).toEqual([
    expect.objectContaining({
      path: "f1.ts",
      message: expect.not.stringContaining("Private correction"),
    }),
  ]);
  expect(events.filter((e) => e.kind === "file-done")).toHaveLength(3);
  expect(f.summariseFile).toHaveBeenCalledTimes(7);
  expect(result).toMatchObject({ failedFilePaths: ["f1.ts"] });
  expect(
    (await f.client.getPullDetails(repo, 1)).cached?.pull?.failedFilePaths,
  ).toEqual(["f1.ts"]);
  expect(result.coverage).toMatchObject({
    listed: 4,
    reviewed: 3,
    failedReviews: 1,
    digest: { bySeverity: { risky: 3, failed: 1 } },
  });
  expect(f.summarisePull.mock.calls[0][1].changes).toContainEqual({
    path: "f1.ts",
    status: "modified",
    severity: "failed",
  });
  fail = false;
  const retried = await f.client.summarisePull(repo, 1, signal());
  expect(retried.coverage?.reviewed).toBe(4);
  expect(retried.coverage?.failedReviews).toBeUndefined();
  expect(retried).not.toHaveProperty("failedFilePaths");
  expect(f.summariseFile.mock.calls.map(([, change]) => change.path)).toEqual([
    "f0.ts",
    "f1.ts",
    "f1.ts",
    "f1.ts",
    "f1.ts",
    "f2.ts",
    "f3.ts",
    "f1.ts",
  ]);
  expect(f.summarisePull).toHaveBeenCalledTimes(2);
});

it("does not publish a rating based only on failed and unrated file assessments", async () => {
  const f = fixture(2, 80, async (_, change) => {
    if (change.path === "f0.ts") throw new ReviewFormatError("Malformed.");
    return { ...fileReport, scores: fixtureScores(null), level: "unrated" };
  });
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow(
    "expected review format",
  );
  expect(f.summarisePull).not.toHaveBeenCalled();
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeUndefined();
});
