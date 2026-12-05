import type { PullReviewResult } from "@workspace/core/contracts";
import { assert, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { data, deferred, launch, pr, report } from "./fixture";

it("keeps commit assessments manual and shows progress for the selected commit", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  const commit = "d".repeat(40);
  getDetails.mockResolvedValue({
    ...data("tip"),
    headCommit: commit,
    commits: {
      items: [{ id: commit, message: "One change" }],
      truncated: false,
    },
  });
  prefs.autoSummarise = true;
  summarise.mockResolvedValueOnce({
    ...report,
    revision: "tip",
    headCommit: commit,
  });
  await controller.open(pr);
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  const reviews = controller.commitReviews.value;
  assert.isDefined(reviews);
  expect(reviews.current.report).toBeUndefined();
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([undefined]);
  const result = { ...report, summary: "Commit only", revision: commit };
  summarise.mockResolvedValueOnce(result);
  await reviews.review();
  expect(summarise.mock.lastCall?.[3]).toEqual({ commit });
  expect(reviews.current.report?.summary).toBe(result.summary);
  expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
    report,
  );
  const late = deferred<typeof result>();
  summarise.mockReturnValueOnce(late.promise);
  controller.selectedFile.value = "a.ts";
  const running = reviews.review();
  expect(controller.selectedFile.value).toBeUndefined();
  await reviews.review();
  expect(reviews.current.report).toBeUndefined();
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  expect(reviews.progressLabel).toBe("Loading commit changes");
  progress({ kind: "files-listed", revision: commit, total: 2 });
  progress({ kind: "file-unavailable", revision: commit, path: "one.ts" });
  expect(reviews.progressLabel).toBe("Commit files checked: 1 of 2");
  progress({ kind: "synthesis", revision: commit });
  expect(reviews.progressLabel).toBe("Writing the commit summary");
  expect(summarise).toHaveBeenCalledTimes(3);
  controller.close();
  expect(summarise.mock.lastCall?.[2].aborted).toBe(true);
  late.resolve({ ...result, summary: "Stale" });
  await running;
  progress({ kind: "files-listed", revision: commit, total: 2 });
  expect(reviews.progressLabel).toBeUndefined();
  expect(reviews.current.report).toBeUndefined();
  expect(reviews.history[0].report.summary).toBe(result.summary);
});

it("does not start a commit review after PR synthesis or when reopening a saved PR", async () => {
  const { controller, getDetails, summarise } = launch();
  const commit = "e".repeat(40);
  const details = {
    ...data("tip"),
    headCommit: commit,
    commits: { items: [{ id: commit, message: "A change" }], truncated: false },
  };
  getDetails.mockResolvedValue(details);
  const overall = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(overall.promise);
  await controller.open(pr);
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  progress({ kind: "files-listed", total: 1, revision: "tip" });
  progress({
    kind: "file-done",
    revision: "tip",
    file: {
      path: "a.ts",
      fingerprint: "f",
      report: {
        summary: "File change.",
        scores: report.scores,
        level: report.level,
        findings: [],
      },
    },
  });
  progress({ kind: "synthesis", revision: "tip" });
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([undefined]);
  overall.resolve({ ...report, revision: "tip", headCommit: commit });
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  controller.close();
  getDetails.mockResolvedValue({
    ...details,
    cached: {
      files: [],
      pull: report,
    },
  });
  await controller.open(pr);
  expect(controller.commitReviews.value?.current.report).toBeUndefined();
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([undefined]);
});

it("reviews the requested row and keeps the tab rating tied to the provider head", async () => {
  const { controller, getDetails, summarise } = launch();
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  getDetails.mockResolvedValue({
    ...data("tip"),
    headCommit: second,
    commits: {
      items: [second, first, "c".repeat(40)].map((id) => ({ id, message: id })),
      truncated: false,
    },
    cached: { pull: report, files: [], commitHistory: [{ id: first, report }] },
  });
  summarise.mockResolvedValueOnce({ ...report, revision: second });
  await controller.open(pr);
  expect(summarise).not.toHaveBeenCalled();
  const reviews = controller.commitReviews.value;
  assert.isDefined(reviews);
  await reviews.review(second);
  expect(
    controller.commitReviews.value?.history.find(({ id }) => id === first)
      ?.report,
  ).toEqual(report);
  expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
    report,
  );
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([
    { commit: second },
  ]);
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(pending.promise);
  const earlier = reviews.review(first);
  expect(summarise.mock.lastCall?.[3]).toEqual({ commit: first });
  expect(reviews.states.get(first)?.phase).toBe("running");
  expect(reviews.current).toEqual({ report });
  const olderReport = {
    ...report,
    level: "dangerous" as const,
    scores: fixtureScores(4),
  };
  pending.resolve({ ...olderReport, revision: first });
  await earlier;
  expect(reviews.states.get(first)?.report).toEqual(olderReport);
  expect(reviews.current.report).toEqual(report);
  reviews.reset();
  reviews.restore({ files: [], commitHistory: reviews.history }, true);
  expect(reviews.current.report).toBeUndefined();
  expect(reviews.history[0]).toMatchObject({ id: first, report: olderReport });
});

it("clears the commit tab rating immediately, never using audit ratings during or after a failed run", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const head = "1".repeat(40);
  const history = [
    {
      id: "2".repeat(40),
      report: {
        ...report,
        level: "dangerous" as const,
        scores: fixtureScores(4),
      },
    },
  ];
  getDetails.mockResolvedValue({
    ...data("tip"),
    headCommit: head,
    cached: {
      files: [],
      pull: report,
      commits: [{ id: head, report }],
      commitHistory: history,
    },
  });
  await controller.open(pr);
  const reviews = controller.commitReviews.value;
  assert.isDefined(reviews);
  expect(reviews.current.report?.level).toBe("low");
  const pending = deferred<PullReviewResult>();
  summarise
    .mockResolvedValueOnce({ ...report, revision: "tip", headCommit: head })
    .mockReturnValueOnce(pending.promise);
  const running = controller.pullReviews.value?.review(pr.number);
  expect(reviews.current.report).toBeUndefined();
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.report,
  ).toBeUndefined();
  await running;
  expect(reviews.current.phase).toBeUndefined();
  void reviews.review();
  expect(reviews.current.phase).toBe("running");
  expect(reviews.current.report).toBeUndefined();
  pending.resolve({ ...report, revision: head });
  await vi.waitFor(() => expect(reviews.current.report?.level).toBe("low"));
  summarise.mockRejectedValueOnce(new Error("Could not review"));
  await reviews.review();
  expect(reviews.current).toEqual({ error: "Could not review" });
  expect(reviews.history.map(({ report }) => report.level)).toEqual([
    "low",
    "dangerous",
  ]);
  expect(controller.pullReviews.value?.states.get(pr.number)?.level).toBe(
    "low",
  );
});
