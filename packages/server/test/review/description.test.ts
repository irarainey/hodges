import type { AnalysisEngine, ReviewProgress } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { serverActivity } from "../../src/observability/activity";
import {
  clearWording,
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
      async () => clearWording,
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

it("does not use a merely clear description to write or regenerate the overview, even if the check supplied a note", async () => {
  const f = fixture(1, 80, undefined, undefined, async () => ({
    ...clearWording,
    note: "The restart logic changes.",
  }));
  f.describe("Change the restart logic.");
  await f.client.summarisePull(repo, 1, signal());
  await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    undefined,
    { overviewOnly: true },
  );
  expect(f.summarisePull).toHaveBeenCalledTimes(2);
  for (const [, evidence] of f.summarisePull.mock.calls)
    expect(evidence).not.toHaveProperty("checkedContext");
});

it("resumes an interrupted description-only check without repeating assessments or replacing the head review", async () => {
  const logs = captureActivity(serverActivity);
  const check = vi
    .fn<NonNullable<AnalysisEngine["checkDescription"]>>()
    .mockRejectedValueOnce(
      new DOMException("private-interruption", "AbortError"),
    )
    .mockResolvedValue(clearWording);
  const f = fixture(2, 80, undefined, undefined, check);
  await f.client.summarisePull(repo, 1, signal());
  f.describe("private-restart-policy");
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
  await expect(resume()).rejects.toThrow();
  const descriptionCheck = { key, ...clearWording };
  await expect(resume()).resolves.toMatchObject({
    ...before?.pull,
    descriptionCheck,
  });
  expect(check.mock.calls[1][1].files).toMatchObject([
    { path: "f0.ts", summary: fileReport.summary },
    { path: "f1.ts", summary: fileReport.summary },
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
    "failed",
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
  expect(f.summarisePull.mock.lastCall?.[1]).not.toHaveProperty(
    "checkedContext",
  );
});

it("keeps completed files but does not publish an overview when the whole review is cancelled during the description check", async () => {
  const f = fixture(1, 80, undefined, undefined, async () => {
    throw new DOMException("Interrupted", "AbortError");
  });
  f.describe("Check the restart behaviour.");
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow();
  expect(f.summarisePull).not.toHaveBeenCalled();
  const { cached } = await f.client.getPullDetails(repo, 1);
  expect(cached?.files).toHaveLength(1);
  expect(cached?.pull).toBeUndefined();
});

it("checks wording between files and overview, and replaces its explanation when the wording changes", async () => {
  const note = "A restart can still leave some jobs unfinished.";
  const explanation = { reason: note };
  const release = gate();
  const check = vi.fn<NonNullable<AnalysisEngine["checkDescription"]>>(
    async () => {
      await release.promise;
      return { verdict: "Incorrect", explanation };
    },
  );
  const f = fixture(1, 80, undefined, undefined, check);
  const guidance = {
    general: "Explain implications for existing installations.",
    repository: "Spend more time on service restarts.",
  };
  await f.client.getPreferences();
  await f.client.updatePreferences({
    changes: {
      repository: { action: "add", url: repo },
      reviewGuidance: guidance.general,
      repositoryPreference: { url: repo, reviewGuidance: guidance.repository },
    },
  });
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
      expect(events.slice(-2)).toMatchObject([
        { kind: "checking-description", key: details.descriptionKey },
        { kind: "model-calls", running: 1, queued: 0 },
      ]),
    );
    expect(check).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        title: "Fixture",
        description: expect.stringContaining(
          "Interrupted jobs now always finish.",
        ),
        files: [expect.objectContaining({ path: "f0.ts" })],
      }),
      expect.any(AbortSignal),
      undefined,
      guidance,
    );
    expect(f.summarisePull).not.toHaveBeenCalled();
    expect(f.summariseFile.mock.lastCall?.at(-1)).toEqual(guidance);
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
    explanation,
  };
  await expect(result).resolves.toMatchObject({ ...report, descriptionCheck });
  expect(
    events
      .filter((e) => e.kind !== "model-calls")
      .map((e) => (e.kind === "synthesis" && e.writing ? "writing" : e.kind)),
  ).toEqual([
    "files-listed",
    "file-start",
    "file-done",
    "checking-description",
    "synthesis",
    "writing",
  ]);
  const overview = f.summarisePull.mock.lastCall;
  expect(overview?.at(-1)).toEqual(guidance);
  expect(overview?.[1]).not.toHaveProperty("description");
  expect(overview?.[1]).not.toHaveProperty("checkedContext");
  expect(JSON.stringify(overview?.[1])).not.toContain(note);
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
  check.mockResolvedValueOnce(clearWording).mockResolvedValueOnce({
    verdict: "Good description",
    explanation: {
      reason: "The wording also explains which jobs can remain unfinished.",
    },
    note: "Restart handling changes for interrupted work.",
  });
  const recheck = (fresh: boolean) =>
    f.client.summarisePull(repo, 1, signal(), undefined, undefined, undefined, {
      resumeDescription: editedKey,
      fresh,
    });
  const filesBefore = f.summariseFile.mock.calls.length;
  const overviewsBefore = f.summarisePull.mock.calls.length;
  await expect(recheck(false)).resolves.toMatchObject({
    ...report,
    descriptionCheck: { key: editedKey, ...clearWording },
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
      return clearWording;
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
