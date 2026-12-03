import type { AnalysisEngine, ReviewProgress } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { serverActivity } from "../../src/observability/activity";
import {
  fileReport,
  fixture,
  gate,
  repo,
  report,
  signal,
} from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it.each([null, "", " \r\n\t"])(
  "skips the description check without losing the PR review when the body is %j",
  async (body) => {
    const check = vi.fn<NonNullable<AnalysisEngine["checkDescription"]>>(
      async () => "Good description",
    );
    const f = fixture(1, 80, undefined, undefined, check);
    f.describe(body);
    const events: ReviewProgress[] = [];
    const result = await f.client.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      {},
      (event) => events.push(event),
    );
    expect(result).toMatchObject(report);
    expect(result).not.toHaveProperty("descriptionCheck");
    expect(check).not.toHaveBeenCalled();
    expect(events.map(({ kind }) => kind)).not.toContain(
      "checking-description",
    );
    const details = await f.client.getPullDetails(repo, 1);
    expect(details.descriptionKey).toBeUndefined();
    expect(details.cached?.pull).toMatchObject(report);
    expect(details.cached?.pull?.descriptionCheck).toBeUndefined();
  },
);

it("resumes an interrupted description check without repeating assessments or replacing the head review", async () => {
  const logs = captureActivity(serverActivity);
  const check = vi
    .fn<NonNullable<AnalysisEngine["checkDescription"]>>()
    .mockRejectedValueOnce(
      new DOMException("private-interruption", "AbortError"),
    )
    .mockResolvedValue("Clear");
  const f = fixture(2, 80, undefined, undefined, check);
  f.describe("private-restart-policy");
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow();
  const {
    descriptionKey: key,
    headCommit: head,
    cached,
  } = await f.client.getPullDetails(repo, 1);
  if (!key || !head) throw Error("Expected a versioned description");
  expect(cached?.pull).toMatchObject(report);
  expect(cached?.pull?.descriptionCheck).toBeUndefined();
  await f.client.summarisePull(repo, 1, signal(), { commit: head });
  const before = (await f.client.getPullDetails(repo, 1)).cached;
  f.summariseFile.mockClear();
  f.summarisePull.mockClear();
  const resume = () =>
    f.client.summarisePull(repo, 1, signal(), undefined, undefined, undefined, {
      resumeDescription: key,
    });
  const descriptionCheck = { key, verdict: "Clear" };
  await expect(resume()).resolves.toMatchObject({
    ...before?.pull,
    descriptionCheck,
  });
  expect(check.mock.calls[1][1].changes).toMatchObject([
    { path: "f0.ts", review: { summary: fileReport.summary } },
    { path: "f1.ts", review: { summary: fileReport.summary } },
  ]);
  expect((await f.client.getPullDetails(repo, 1)).cached).toEqual({
    ...before,
    pull: { ...before?.pull, descriptionCheck },
  });
  await expect(resume()).resolves.toMatchObject({ descriptionCheck });
  f.describe("private-edited-wording");
  await expect(resume()).rejects.toThrow(/no longer matches/);
  expect(f.summariseFile).not.toHaveBeenCalled();
  expect(f.summarisePull).not.toHaveBeenCalled();
  expect(check).toHaveBeenCalledTimes(2);
  const actions = logs.filter((row) => row.action === "checkDescription");
  expect(actions.map((row) => row.outcome)).toEqual([
    "started",
    "completed",
    "started",
    "completed",
    "started",
    "failed",
  ]);
  expect(JSON.stringify(logs)).not.toContain(key);
  expect(JSON.stringify(logs)).not.toContain("private-");
});

it("keeps the completed overview and reports an exhausted description timeout on reopen", async () => {
  const check = vi
    .fn<NonNullable<AnalysisEngine["checkDescription"]>>()
    .mockRejectedValue(
      new DOMException("private-provider-response", "TimeoutError"),
    );
  const f = fixture(1, 80, undefined, undefined, check);
  f.describe("The job resumes after an interruption.");
  const { descriptionKey: key } = await f.client.getPullDetails(repo, 1);
  const result = await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    undefined,
    {},
    () => {},
  );
  const expected = {
    ...report,
    descriptionCheck: { key, verdict: null, timedOut: true },
  };
  expect(result).toMatchObject(expected);
  expect(JSON.stringify(result)).not.toContain("private-provider-response");
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toMatchObject(
    expected,
  );
  expect(check).toHaveBeenCalledTimes(4);
  expect(f.summariseFile).toHaveBeenCalledOnce();
  expect(f.summarisePull).toHaveBeenCalledOnce();
});

it("reviews the head while the description check is pending and retains both results", async () => {
  const release = gate();
  const check = vi.fn<NonNullable<AnalysisEngine["checkDescription"]>>(
    async () => {
      await release.promise;
      return "Incorrect";
    },
  );
  const f = fixture(1, 80, undefined, undefined, check);
  const guidance = "Explain implications for existing installations.";
  await f.client.getPreferences();
  await f.client.updatePreferences({ changes: { reviewGuidance: guidance } });
  const prefix = `Interrupted jobs now always finish. ${"Deployment notes. ".repeat(200)}`;
  f.describe(`${prefix}No known exceptions.`);
  const details = await f.client.getPullDetails(repo, 1);
  const events: ReviewProgress[] = [];
  const result = f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    undefined,
    {},
    (e) => events.push(e),
  );
  try {
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({
        kind: "checking-description",
        key: details.descriptionKey,
        headCommit: details.headCommit,
        report,
      }),
    );
    expect(check).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        title: "Fixture",
        description: expect.stringContaining(
          "Interrupted jobs now always finish.",
        ),
        changes: [expect.objectContaining({ path: "f0.ts" })],
      }),
      report.summary,
      expect.any(AbortSignal),
      undefined,
      guidance,
    );
    expect(f.summarisePull.mock.lastCall?.at(-1)).toBe(guidance);
    expect(f.summariseFile.mock.lastCall?.at(-1)).toBe(guidance);
    if (!details.headCommit) throw Error("Expected a head commit");
    await expect(
      f.client.summarisePull(repo, 1, signal(), { commit: details.headCommit }),
    ).resolves.toMatchObject({ revision: details.headCommit });
    expect(
      (await f.client.getPullDetails(repo, 1)).cached?.pull?.descriptionCheck,
    ).toBeUndefined();
  } finally {
    release.resolve();
  }
  const descriptionCheck = {
    key: details.descriptionKey,
    verdict: "Incorrect",
  };
  await expect(result).resolves.toMatchObject({ ...report, descriptionCheck });
  expect((await f.client.getPullDetails(repo, 1)).cached).toMatchObject({
    pull: { descriptionCheck },
    commits: [{ id: details.headCommit, report }],
  });
  f.describe(`${prefix}Interrupted jobs can now be left unfinished.`);
  const edited = await f.client.getPullDetails(repo, 1);
  expect(edited.descriptionKey).not.toBe(details.descriptionKey);
  expect(edited.cached?.pull).toMatchObject(report);
  expect(edited.cached?.pull?.descriptionCheck).toBeUndefined();
  expect(edited.cached?.commits).toMatchObject([
    { id: details.headCommit, report },
  ]);
  expect(edited.cached?.pull?.previous).toBeUndefined();
  const editedKey = edited.descriptionKey;
  expect.assert(editedKey);
  check
    .mockResolvedValueOnce("Clear")
    .mockResolvedValueOnce("Good description");
  const recheck = (fresh: boolean) =>
    f.client.summarisePull(repo, 1, signal(), undefined, undefined, undefined, {
      resumeDescription: editedKey,
      fresh,
    });
  const filesBefore = f.summariseFile.mock.calls.length;
  const overviewsBefore = f.summarisePull.mock.calls.length;
  await expect(recheck(false)).resolves.toMatchObject({
    ...report,
    descriptionCheck: { key: editedKey, verdict: "Clear" },
  });
  await expect(recheck(true)).resolves.toMatchObject({
    ...report,
    descriptionCheck: { key: editedKey, verdict: "Good description" },
  });
  const after = await f.client.getPullDetails(repo, 1);
  expect(after.cached?.files).toEqual(edited.cached?.files);
  expect(after.cached?.commits).toEqual(edited.cached?.commits);
  expect(after.cached?.pull?.reviewedAt).toBe(edited.cached?.pull?.reviewedAt);
  expect(check).toHaveBeenCalledTimes(3);
  expect(f.summariseFile).toHaveBeenCalledTimes(filesBefore);
  expect(f.summarisePull).toHaveBeenCalledTimes(overviewsBefore);
});

it.each(["description", "head"])(
  "does not save a verdict when the %s changes during the check",
  async (change) => {
    const f = fixture(1, 80, undefined, undefined, async () => {
      if (change === "description") f.describe("Edited during the check.");
      else f.push();
      return "Good description";
    });
    f.describe("Change how interrupted jobs restart.");
    await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow(
      "PR changed",
    );
    expect(
      (await f.client.getPullDetails(repo, 1)).cached?.pull?.descriptionCheck,
    ).toBeUndefined();
  },
);

it("rejects a late edit to a long description during a review", async () => {
  const prefix = "a".repeat(3200);
  const f = fixture(1, 80, async () => {
    f.describe(`${prefix}new intent`);
    return fileReport;
  });
  f.describe(`${prefix}old intent`);
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow(
    "PR changed",
  );
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeUndefined();
});
