import type { AnalysisEngine } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { serverActivity } from "../../src/observability/activity";
import {
  clearWording,
  fixture,
  gate,
  repo,
  report,
  signal,
} from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it("regenerates only the overview, keeping files, commit and matching description verdict", async () => {
  const logs = captureActivity(serverActivity);
  const note = "Pending jobs are recovered on restart.";
  const check = vi.fn<NonNullable<AnalysisEngine["checkDescription"]>>(
    async () => ({
      verdict: "Good description",
      explanation: clearWording.explanation,
      note,
    }),
  );
  const f = fixture(2, 80, undefined, undefined, check);
  f.describe("private-original-description");
  await f.client.summarisePull(repo, 1, signal());
  const { headCommit } = await f.client.getPullDetails(repo, 1);
  expect.assert(headCommit);
  await f.client.summarisePull(repo, 1, signal(), { commit: headCommit });
  const { cached } = await f.client.getPullDetails(repo, 1);
  f.summariseFile.mockClear();
  f.summarisePull.mockClear();
  const summary =
    "Restart now preserves pending jobs.\n\nInterrupted jobs resume after a restart.";
  f.summarisePull.mockResolvedValue({ ...report, summary });
  const overview = () =>
    f.client.summarisePull(repo, 1, signal(), undefined, undefined, undefined, {
      overviewOnly: true,
    });
  const result = await overview();
  expect(result).toMatchObject({
    summary,
    coverage: { reviewed: 2, reusedFiles: 2 },
    descriptionCheck: { verdict: "Good description", note },
  });
  expect(f.summarisePull.mock.lastCall?.[1].checkedContext).toBe(note);
  expect(result).not.toHaveProperty("fileReviews");
  const after = await f.client.getPullDetails(repo, 1);
  expect(after.cached).toEqual({
    ...cached,
    pull: {
      ...cached?.pull,
      summary,
      reviewedAt: result.reviewedAt,
      coverage: result.coverage,
    },
  });
  f.describe("private-edited-description");
  expect(await overview()).not.toHaveProperty("descriptionCheck");
  expect(f.summarisePull.mock.lastCall?.[1]).not.toHaveProperty(
    "checkedContext",
  );
  expect(
    (await f.client.getPullDetails(repo, 1)).cached?.pull,
  ).not.toHaveProperty("descriptionCheck");
  expect(f.summarisePull).toHaveBeenCalledTimes(2);
  expect(f.summariseFile).not.toHaveBeenCalled();
  expect(check).toHaveBeenCalledOnce();
  expect(
    logs
      .filter(({ action }) => action === "reviewOverview")
      .map(({ outcome }) => outcome),
  ).toEqual(["started", "completed", "started", "completed"]);
  expect(JSON.stringify(logs)).not.toContain("private-");
});

it("directs the user to the toolbar instead of reviewing missing or outdated files", async () => {
  const logs = captureActivity(serverActivity);
  const f = fixture(2, 80);
  const overview = () =>
    f.client.summarisePull(repo, 1, signal(), undefined, undefined, undefined, {
      overviewOnly: true,
    });
  await expect(overview()).rejects.toThrow(
    "Use the PR toolbar to review all files",
  );
  expect(
    logs.filter((r) => r.action === "reviewExecution").at(-1),
  ).toMatchObject({
    outcome: "failed",
    context: { reviewScope: "overview-only", freshRequested: "no" },
    metrics: { fileCacheNotFound: expect.any(Number), fileCacheHits: 0 },
  });
  expect(f.summariseFile).not.toHaveBeenCalled();
  expect(f.summarisePull).not.toHaveBeenCalled();
  await f.client.summarisePull(repo, 1, signal());
  const provider = vi.mocked(fetch).getMockImplementation();
  expect.assert(provider);
  await vi.mocked(fetch).withImplementation(
    async (url, init) => {
      if (new URL(String(url)).pathname.endsWith("/files"))
        return Response.json(
          [0, 1].map((i) => ({
            filename: `f${i}.ts`,
            status: "modified",
            patch: "+differentEvidence()",
          })),
        );
      return provider(url, init);
    },
    async () => {
      await expect(overview()).rejects.toThrow(
        "Use the PR toolbar to review all files",
      );
      expect(
        logs.filter((r) => r.action === "reviewExecution").at(-1)?.metrics,
      ).toMatchObject({
        fileCacheHits: 0,
        fileCacheMismatch: expect.any(Number),
      });
    },
  );
  f.push();
  await expect(overview()).rejects.toThrow(
    "Use the PR toolbar to review all files",
  );
  expect(f.summariseFile).toHaveBeenCalledTimes(2);
  expect(f.summarisePull).toHaveBeenCalledOnce();
});

it("keeps the previous review when overview synthesis is cancelled", async () => {
  const f = fixture(1, 80);
  await f.client.summarisePull(repo, 1, signal());
  const { cached } = await f.client.getPullDetails(repo, 1);
  const started = gate();
  const release = gate();
  f.summarisePull.mockImplementationOnce(async () => {
    started.resolve();
    await release.promise;
    return { ...report, summary: "Cancelled summary." };
  });
  const controller = new AbortController();
  const pending = f.client.summarisePull(
    repo,
    1,
    controller.signal,
    undefined,
    undefined,
    undefined,
    { overviewOnly: true },
  );
  try {
    await started.promise;
    controller.abort();
  } finally {
    release.resolve();
  }
  await expect(pending).rejects.toThrow();
  expect((await f.client.getPullDetails(repo, 1)).cached).toEqual(cached);
  expect(f.summariseFile).toHaveBeenCalledOnce();
});

it("finishes overview synthesis when a file is reviewed again with the same inputs", async () => {
  const f = fixture(1, 80);
  await f.client.summarisePull(repo, 1, signal());
  const { cached } = await f.client.getPullDetails(repo, 1);
  const file = cached?.files[0];
  expect.assert(file);
  const started = gate();
  const release = gate();
  f.summarisePull.mockImplementationOnce(async () => {
    started.resolve();
    await release.promise;
    return report;
  });
  const overview = f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    undefined,
    {
      overviewOnly: true,
    },
  );
  try {
    await started.promise;
    const refreshed = await f.client.summarisePull(repo, 1, signal(), {
      path: file.path,
      fingerprint: file.fingerprint,
    });
    expect(refreshed).toMatchObject({ overviewCurrent: true });
  } finally {
    release.resolve();
  }
  await expect(overview).resolves.toMatchObject({ summary: report.summary });
  expect(f.summarisePull).toHaveBeenCalledTimes(2);
});
