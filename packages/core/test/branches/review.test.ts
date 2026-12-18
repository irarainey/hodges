import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  generatePullTitle,
  getBranchComparison,
  reviewBranch,
  reviewBranchFile,
} from "../../src/branches/review";
import { ReviewCache } from "../../src/cache/review-cache";
import type { PullAssessments } from "../../src/contracts/analysis-engine";
import {
  type ReviewProgress,
  reviewBudget,
} from "../../src/contracts/review-options";
import { pullReviewPrompt } from "../../src/copilot/prompts";
import { StaleFileDiffError } from "../../src/repository/errors";
import { reviewRequestTimeout } from "../../src/review/models/policy";
import { ReviewError } from "../../src/review/reports/errors";
import { parsePullReport } from "../../src/review/reports/parse";
import { fixtureScores } from "../fixtures/risk-scores";
import {
  ancestor,
  compare,
  data,
  engine,
  gate,
  head,
  provider,
  request,
} from "./fixture";

afterEach(() => vi.unstubAllGlobals());

it("checks a GitHub branch rename against the listed blob, not the zero line counts", async () => {
  const comparison = data();
  const file = {
    filename: "new.ts",
    previous_filename: "src/old.ts",
    status: "renamed",
    additions: 0,
    deletions: 0,
    sha: createHash("sha1").update("blob 4\0same").digest("hex"),
  };
  comparison.files = [file];
  const { fetch } = provider(comparison);
  const fixture = fetch.getMockImplementation();
  if (!fixture) throw Error("Missing provider");
  let before = "same";
  fetch.mockImplementation(async (url, init) => {
    if (url.pathname.endsWith("/contents/src/old.ts")) {
      expect(url.searchParams.get("ref")).toBe(ancestor);
      return new Response(before);
    }
    return fixture(url, init);
  });
  expect((await compare()).files.items[0]).toMatchObject({
    partial: false,
    patch: "similarity index 100%\nrename from src/old.ts\nrename to new.ts",
  });
  before = "different";
  expect((await compare()).files.items[0]).toMatchObject({ partial: true });
});

it("renews the standalone branch deadline between completed blocks", async () => {
  const response = data();
  response.files[0] = {
    filename: "long.ts",
    status: "added",
    additions: 1700,
    deletions: 0,
    patch: `@@ -0,0 +1,1700 @@\n${"+row\n".repeat(1700)}`,
  };
  provider(response);
  const { revision } = await compare();
  const options = request(revision);
  options.slots.setLimit(1);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const model = engine();
  model.summariseFile.mockImplementation(async (_, _file, signal) => {
    vi.advanceTimersByTime(reviewRequestTimeout(undefined, true) / 2 + 1);
    signal.throwIfAborted();
    return {
      level: "ok",
      scores: fixtureScores(0),
      summary: "One block.",
      findings: [],
    };
  });
  const reviewed = await reviewBranchFile(
    { ...model, combineFileSummaries: async () => ({ summary: "Combined." }) },
    { ...options, path: "long.ts" },
  );
  expect(reviewed.report).toMatchObject({
    reviewedChunks: 2,
    summary: "Combined.",
  });
});

it("reviews only complete eligible diffs and synthesises their evidence without PR metadata", async () => {
  provider();
  const { revision } = await compare();
  const model = engine();
  model.summarisePull.mockImplementationOnce(async (_, evidence) =>
    parsePullReport(
      JSON.stringify({
        changeCount: 1,
        summary: "The editor keeps drafts when a save fails.",
        scores: fixtureScores(0),
        outcomeRefs: [[0]],
      }),
      reviewBudget("whole PR"),
      evidence.profile,
      evidence,
    ),
  );
  const result = await reviewBranch(model, request(revision));
  expect(result).toMatchObject({
    revision,
    files: [{ path: "draft.ts", report: { reviewedHead: head } }],
    overview: {
      coverage: { reviewed: 1, listed: 2, excludedFiles: 1 },
      sources: { revision, sections: [{ paths: ["draft.ts"] }] },
    },
  });
  expect(model.checkDescription).not.toHaveBeenCalled();
  expect(model.summarisePull).toHaveBeenCalledOnce();
  expect(
    pullReviewPrompt(
      model.summarisePull.mock.calls[0][1],
      reviewBudget("whole PR"),
    ).instruction,
  ).not.toContain("suggestedTitle");
  expect(model.summariseFile).toHaveBeenCalledTimes(1);
  expect(model.summarisePull.mock.calls[0][1]).toMatchObject({
    branchComparison: true,
    partial: true,
  });
  expect(model.summarisePull.mock.calls[0][1]).not.toHaveProperty(
    "description",
  );
});

it("only returns a title for the comparison the user selected, including after inference", async () => {
  const { refs } = provider();
  const { revision } = await compare();
  const titlePull = vi.fn(async () => {
    refs.head = ancestor;
    return "Keep drafts";
  });
  await expect(
    generatePullTitle({ titlePull }, request("0".repeat(64))),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(titlePull).not.toHaveBeenCalled();
  await expect(
    generatePullTitle({ titlePull }, request(revision)),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(titlePull).toHaveBeenCalledOnce();
});

it("rejects an old comparison before inference, and discards results if the default tip moved during inference", async () => {
  const { refs } = provider();
  const { revision } = await compare();
  const model = engine();
  await expect(
    reviewBranch(model, request("0".repeat(64))),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(model.summariseFile).not.toHaveBeenCalled();
  model.summarisePull.mockImplementationOnce(async () => {
    refs.base = ancestor;
    return {
      level: "ok",
      scores: fixtureScores(0),
      summary: "The draft survives.",
    };
  });
  await expect(reviewBranch(model, request(revision))).rejects.toBeInstanceOf(
    StaleFileDiffError,
  );
});

it("does not run a model on a branch already contained in the default branch", async () => {
  const response = data();
  Object.assign(response, {
    merge_base_commit: { sha: head },
    total_commits: 0,
    commits: [],
    files: [],
  });
  provider(response);
  const { revision } = await compare();
  const model = engine();
  await expect(reviewBranch(model, request(revision))).rejects.toThrow(
    "no file changes",
  );
  expect(model.summariseFile).not.toHaveBeenCalled();
  expect(model.summarisePull).not.toHaveBeenCalled();
});

it("awaits the successful, unavailable and failed file notifications before writing an explicitly partial overview", async () => {
  const comparison = data();
  comparison.files.push({ ...comparison.files[0], filename: "retry.ts" });
  provider(comparison);
  const { revision, files } = await compare();
  const model = engine();
  const good = {
    summary: "Drafts survive.",
    scores: fixtureScores(0),
    level: "ok",
    findings: [],
  } as const;
  model.summariseFile.mockImplementation(async (_, change) => {
    if (change.path === "retry.ts") throw new ReviewError("Retry this file.");
    return { ...good, findings: [] };
  });
  const events: ReviewProgress[] = [];
  const blocked = gate();
  const resume = gate();
  const metrics = vi.fn();
  const review = reviewBranch(model, {
    ...request(revision),
    metrics,
    progress: async (event) => {
      events.push(event);
      if (event.kind === "file-done") {
        blocked.release();
        await resume.promise;
      }
    },
  });
  await blocked.promise;
  await setImmediate();
  expect(events[0]).toEqual({ kind: "files-listed", total: 3, revision });
  expect(model.summarisePull).not.toHaveBeenCalled();
  expect(events.some((event) => event.kind === "synthesis")).toBe(false);
  resume.release();
  const result = await review;
  expect(events.every((event) => event.revision === revision)).toBe(true);
  expect(events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "file-start", path: "draft.ts" }),
      expect.objectContaining({
        kind: "file-done",
        file: { ...result.files[0], fingerprint: files.items[0].fingerprint },
      }),
      expect.objectContaining({
        kind: "file-error",
        path: "retry.ts",
        message: "Retry this file.",
      }),
      expect.objectContaining({ kind: "file-unavailable", path: "huge.ts" }),
    ]),
  );
  expect(events.slice(-4)).toEqual([
    { kind: "synthesis", revision },
    { kind: "synthesis", revision, writing: true },
    { kind: "model-calls", running: 1, queued: 0, revision },
    { kind: "model-calls", running: 0, queued: 0, revision },
  ]);
  expect(result.overview).toMatchObject({
    failedFilePaths: ["retry.ts"],
    coverage: {
      reviewed: 1,
      listed: 3,
      failedReviews: 1,
      excludedFiles: 1,
      breakdown: { risk: { ok: 1 } },
    },
  });

  expect(model.summarisePull.mock.calls[0][1].partial).toBe(true);
  expect(metrics).toHaveBeenCalledWith(
    expect.objectContaining({
      filesListed: 4,
      filesExcluded: 1,
      filesReviewed: 1,
      filesFailed: 1,
      filesUnavailable: 1,
      fileCacheNotChecked: 2,
    }),
  );
});

it("does not settle for an overview when all eligible assessments failed", async () => {
  provider();
  const { revision } = await compare();
  const model = engine();
  const failure = new ReviewError("Retry this file.");
  model.summariseFile.mockRejectedValue(failure);
  const events: ReviewProgress[] = [];
  await expect(
    reviewBranch(model, {
      ...request(revision),
      progress: (event) => {
        events.push(event);
      },
    }),
  ).rejects.toBe(failure);
  expect(events).toContainEqual({
    kind: "file-error",
    revision,
    path: "draft.ts",
    message: failure.message,
  });
  expect(model.summarisePull).not.toHaveBeenCalled();
});

it("cannot turn cancellation during file delivery into a successful partial overview", async () => {
  provider();
  const { revision } = await compare();
  const model = engine();
  const cancel = new AbortController();
  await expect(
    reviewBranch(model, {
      ...request(revision),
      signal: cancel.signal,
      progress: (event) => {
        if (event.kind === "file-done") cancel.abort();
      },
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(model.summarisePull).not.toHaveBeenCalled();
});

it("announces large overview groups after the file work and before writing", async () => {
  const comparison = data();
  comparison.files = Array.from({ length: 64 }, (_, i) => ({
    ...comparison.files[0],
    filename: `draft${i}.ts`,
  }));
  provider(comparison);
  const { revision } = await compare();
  const model = engine();
  model.summariseFile.mockResolvedValue({
    summary: "The draft survives.".repeat(80),
    level: "ok",
    scores: fixtureScores(0),
    findings: [],
  });
  const events: ReviewProgress[] = [];
  const combine = vi.fn<NonNullable<PullAssessments["combineOverviewGroup"]>>(
    async (_, inputs) => [
      { path: inputs[0].path, summary: "The drafts survive." },
    ],
  );
  const service = { ...model, combineOverviewGroup: combine };
  const cache = new ReviewCache();
  const options = {
    ...request(revision),
    model: "fixture-model",
    checkpoints: cache.checkpoints,
  };
  await reviewBranch(service, {
    ...options,
    progress: (event) => {
      events.push(event);
    },
  });
  const lastFile = events.findLastIndex((event) => event.kind === "file-done");
  const groups = events
    .slice(lastFile + 1)
    .flatMap((event) =>
      event.kind === "synthesis" && event.groups ? [event.groups] : [],
    );
  expect(groups[0]).toMatchObject({ completed: 0 });
  expect(groups.at(-1)?.completed).toBe(groups[0].total);
  expect(events.findLast((event) => event.kind === "synthesis")).toMatchObject({
    writing: true,
  });
  combine.mockClear();
  await reviewBranch(service, options);
  expect(combine).not.toHaveBeenCalled();
  expect(model.summarisePull).toHaveBeenCalledTimes(2);
  const other = await getBranchComparison(
    options.grant,
    options.credentials,
    "same-head",
    options.signal,
  );
  await reviewBranch(service, {
    ...options,
    branch: other.branch,
    revision: other.revision,
  });
  expect(combine).toHaveBeenCalled();
  cache.forget(options.grant.url);
  combine.mockClear();
  await reviewBranch(service, options);
  expect(combine).toHaveBeenCalled();
});
