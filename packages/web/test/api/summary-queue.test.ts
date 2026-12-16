import type { FileReport, PullReport } from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { webActivity } from "../../src/api/activity";
import {
  queueSummary,
  reviewActivity,
  setQueueLimit,
} from "../../src/api/summary-queue";

const pull = {
  repository: "https://github.com/private-org/private-repo",
  number: 870449,
};

it("shares three slots across reviews, skips cancelled waiters and releases a slot on failure", async () => {
  setQueueLimit(3);
  const records = captureActivity(webActivity);
  const report: PullReport = {
    level: "low",
    scores: fixtureScores(1),
    summary: "Text updated.\n\nOnly the wording changes.",
  };
  const active = { ...pull, signal: new AbortController().signal };
  const slots = Array.from({ length: 3 }, () => {
    let finish!: (value: PullReport) => void;
    let fail!: (error: Error) => void;
    const run = vi.fn(
      () =>
        new Promise<PullReport>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    );
    const result = queueSummary("queueManualPull", active, run);
    return {
      run,
      result,
      finish: () => finish(report),
      fail: () => fail(new Error("Disconnected")),
    };
  });
  expect(slots.every((slot) => slot.run.mock.calls.length === 1)).toBe(true);
  const closed = new AbortController();
  const fileReport: FileReport = {
    level: report.level,
    scores: report.scores,
    summary: report.summary,
    findings: [],
  };
  const file = vi.fn(async () => fileReport);
  const skipped = queueSummary(
    "queueAutomaticFile",
    { ...pull, signal: closed.signal },
    file,
  );
  const last = queueSummary("queueManualFile", active, file);
  expect(reviewActivity.value).toMatchObject({
    running: 3,
    filesQueued: 2,
  });
  closed.abort(new DOMException("private-file-name", "AbortError"));
  await expect(skipped).rejects.toMatchObject({ name: "AbortError" });
  expect(reviewActivity.value).toMatchObject({
    running: 3,
    filesQueued: 1,
  });
  expect(file).not.toHaveBeenCalled();
  slots[1].fail();
  await expect(slots[1].result).rejects.toThrow("Disconnected");
  await expect(last).resolves.toEqual(fileReport);
  expect(reviewActivity.value).toMatchObject({
    running: 2,
    filesQueued: 0,
  });
  expect(file).toHaveBeenCalledOnce();
  expect(
    records
      .filter((r) => r.action === "queueAutomaticFile")
      .map((r) => r.outcome),
  ).toEqual(["started", "cancelled"]);
  expect(
    records.filter((r) => r.action === "queueManualFile").map((r) => r.outcome),
  ).toEqual(["started", "completed"]);
  expect(records[0].pullKey).toMatch(/^[a-f0-9]{64}$/);
  expect(records.every((record) => record.pullKey === records[0].pullKey)).toBe(
    true,
  );
  expect(JSON.stringify(records)).not.toMatch(/private-|870449/);
  slots[0].finish();
  slots[2].finish();
  await Promise.all([slots[0].result, slots[2].result]);
  expect(reviewActivity.value).toEqual({
    running: 0,
    filesRunning: 0,
    filesQueued: 0,
    callsRunning: 0,
    callsQueued: 0,
  });
  setQueueLimit(5);
});

it("admits queued work when the limit rises and drains existing work when it falls", async () => {
  setQueueLimit(1);
  const started: number[] = [];
  const finish: Array<() => void> = [];
  const jobs = Array.from({ length: 9 }, (_, i) =>
    queueSummary(
      "queueManualPull",
      { ...pull, signal: new AbortController().signal },
      async () => {
        started.push(i);
        await new Promise<void>((resolve) => {
          finish[i] = resolve;
        });
        return {
          level: "low",
          scores: fixtureScores(1),
          summary: "Example.\n\nThe change is confined to the fixture.",
        } as const;
      },
    ),
  );
  expect(started).toEqual([0]);
  setQueueLimit(8);
  await vi.waitFor(() => expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7]));
  expect(reviewActivity.value.running).toBe(8);
  setQueueLimit(1);
  for (const done of finish.slice(0, 7)) done();
  await Promise.all(jobs.slice(0, 7));
  expect(reviewActivity.value.running).toBe(1);
  expect(started).toHaveLength(8);
  finish[7]();
  await vi.waitFor(() => expect(started[8]).toBe(8));
  finish[8]();
  await Promise.all(jobs);
  expect(() => setQueueLimit(13)).toThrow();
  setQueueLimit(5);
});

it("sums current model counts across reviews and files without counting a pending review", async () => {
  setQueueLimit(2);
  const active = { ...pull, signal: new AbortController().signal };
  let finish!: () => void;
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const review = queueSummary("queueManualPull", active, async (track) => {
    track({ kind: "model-calls", running: 2, queued: 1 });
    track({ kind: "model-calls", running: 1, queued: 0 });
    await hold;
  });
  const file = queueSummary("queueManualFile", active, async (track) => {
    track({ kind: "model-calls", running: 1, queued: 2 });
    await hold;
  });
  const next = queueSummary("queueCommit", active, async () => {});
  try {
    expect(reviewActivity.value).toEqual({
      running: 1,
      filesRunning: 1,
      filesQueued: 0,
      callsRunning: 2,
      callsQueued: 2,
    });
  } finally {
    finish();
    await Promise.all([review, file, next]);
    setQueueLimit(5);
  }
  expect(reviewActivity.value).toMatchObject({
    callsRunning: 0,
    callsQueued: 0,
  });
});
