import type {
  PullReviewResult,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import { assert, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { data, deferred, launch, pr, report } from "./fixture";

it("labels a file that failed before its PR was opened, then clears the label on a successful retry", async () => {
  const { controller, prefs, summarise } = launch();
  prefs.autoSummarise = false;
  const reviews = controller.pullReviews.value;
  assert.isDefined(reviews);
  summarise.mockImplementationOnce(
    async (
      _repo,
      _pr,
      _signal,
      _selection,
      _model,
      _length,
      _options,
      progress,
    ) => {
      progress?.({ kind: "files-listed", revision: "a", total: 1 });
      progress?.({
        kind: "file-error",
        revision: "a",
        path: "a.ts",
        message: "Model timed out.",
      });
      throw new Error("Review failed.");
    },
  );
  await reviews.review(pr.number);
  await controller.open(pr);
  const state = () => controller.fileReviews.value?.stateFor("a.ts");
  expect(state()).toEqual({ kind: "error", message: "Model timed out." });
  await controller.refreshDetails();
  expect(state()?.kind).toBe("error");
  const patch = {
    path: "a.ts",
    kind: "patch",
    status: "added",
    partial: false,
    fingerprint: "a",
    patch: "+a",
  } as const;
  summarise.mockRejectedValueOnce(new Error("Model unavailable."));
  await controller.fileReviews.value?.review("a.ts", patch);
  await controller.refreshDetails();
  expect(state()).toEqual({ kind: "error", message: "Model unavailable." });
  summarise.mockResolvedValueOnce({ ...report, findings: [] });
  await controller.fileReviews.value?.review("a.ts", patch);
  await controller.refreshDetails();
  expect(state()).toBeUndefined();
});

it("restores only the failed paths from a saved partial overview and drops labels on a new revision", async () => {
  const { controller, prefs, getDetails } = launch();
  prefs.autoSummarise = false;
  const failed = {
    ...report,
    failedFilePaths: ["a.ts"],
    coverage: {
      listed: 2,
      reviewed: 0,
      failedReviews: 1,
      partialDiffs: 0,
      listTruncated: false,
    },
  };
  getDetails.mockResolvedValueOnce({
    ...data("a"),
    cached: { files: [], pull: failed },
  });
  await controller.open(pr);
  expect(controller.fileReviews.value?.stateFor("a.ts")?.kind).toBe("error");
  expect(
    controller.fileReviews.value?.stateFor("unreviewed.ts"),
  ).toBeUndefined();
  getDetails.mockResolvedValueOnce({
    ...data("b"),
    cached: { files: [], pull: { ...failed, previous: true } },
  });
  await controller.refreshDetails();
  expect(controller.fileReviews.value?.stateFor("a.ts")).toBeUndefined();
});

it("withholds progress and results for a newer revision until matching details are loaded", async () => {
  const { controller, getDetails, summarise } = launch();
  const finished = deferred<PullReviewResult>();
  const refreshed = deferred<ReviewedPullDetails>();
  getDetails
    .mockResolvedValueOnce(data("a"))
    .mockReturnValueOnce(refreshed.promise);
  summarise.mockReturnValueOnce(finished.promise);
  await controller.open(pr);
  const state = () => controller.pullReviews.value?.states.get(pr.number);
  const file = {
    path: "a.ts",
    fingerprint: "b",
    report: { ...report, findings: [] },
  };
  const progress = summarise.mock.calls[0][7];
  assert.isDefined(progress);
  progress({ kind: "files-listed", revision: "b", total: 1 });
  progress({ kind: "file-done", file, revision: "b" });
  progress({
    kind: "checking-description",
    revision: "b",
    key: "key",
  });
  expect(controller.details.value?.revision).toBe("a");
  expect(state()?.report).toBeUndefined();
  expect(controller.fileReviews.value?.completed.size).toBe(0);
  expect(getDetails).toHaveBeenCalledTimes(2);
  progress({ kind: "synthesis", revision: "b" });
  expect(state()?.phase).toBe("running");
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  finished.resolve({
    ...report,
    revision: "b",
    headCommit: "b",
    fileReviews: [file],
  });
  await vi.waitFor(() => expect(getDetails).toHaveBeenCalledTimes(2));
  expect(state()?.report).toBeUndefined();
  refreshed.resolve({
    ...data("b"),
    headCommit: "b",
    cached: { pull: report, files: [file] },
  });
  await vi.waitFor(() => expect(controller.details.value?.revision).toBe("b"));
  expect(state()?.report).toEqual(report);
  expect(controller.fileReviews.value?.completed.get("a.ts")).toEqual(file);
  expect(summarise).toHaveBeenCalledTimes(1);
});

it("replays streamed file results onto matching details before the overview finishes", async () => {
  const { controller, getDetails, summarise } = launch();
  const finished = deferred<PullReviewResult>();
  const refreshing = deferred<ReviewedPullDetails>();
  getDetails
    .mockResolvedValueOnce(data("old"))
    .mockReturnValueOnce(refreshing.promise);
  summarise.mockReturnValueOnce(finished.promise);
  await controller.open(pr);
  const progress = summarise.mock.calls[0][7];
  assert.isDefined(progress);
  const file = {
    path: "a.ts",
    fingerprint: "new",
    report: { ...report, findings: [] },
  };
  progress({ kind: "files-listed", total: 2, revision: "new" });
  progress({ kind: "file-done", file, revision: "new" });
  expect(controller.fileReviews.value?.completed.size).toBe(0);
  refreshing.resolve(data("new"));
  await vi.waitFor(() =>
    expect(controller.fileReviews.value?.completed.get("a.ts")).toEqual(file),
  );
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.fileCount,
  ).toEqual({ checked: 1, total: 2, reviewed: 1 });
  finished.resolve({ ...report, revision: "new" });
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  expect(getDetails).toHaveBeenCalledTimes(2);
});

it("does not let late open details replace or review the superseded revision", async () => {
  const { controller, getDetails, summarise } = launch();
  const old = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(old.promise).mockResolvedValue(data("b"));
  summarise.mockResolvedValueOnce({ ...report, revision: "b" });
  const opening = controller.open(pr);
  await nextTick();
  await controller.pullQueue.value?.refresh(pr.number);
  old.resolve(data("a"));
  await opening;
  expect(controller.details.value?.revision).toBe("b");
  expect(summarise).toHaveBeenCalledOnce();
  expect(summarise.mock.calls[0][6]?.snapshot).toBe("snapshot-b");
});

it.each([
  [true, true],
  [false, true],
  [true, false],
] as const)(
  "recognises an outdated saved review on open (automatic reviews %s, re-review new head %s)",
  async (auto, newHead) => {
    const { controller, prefs, getDetails, summarise } = launch();
    prefs.autoSummarise = auto;
    prefs.autoReviewNewHead = newHead;
    const outdatedHead = "a".repeat(40),
      headCommit = "b".repeat(40);
    const state = () => controller.pullReviews.value?.states.get(pr.number);
    getDetails.mockResolvedValue({
      ...data("new"),
      headCommit,
      cached: {
        files: [
          {
            path: "a.ts",
            fingerprint: "saved",
            report: { ...report, findings: [], previous: true },
          },
        ],
        outdatedHead,
        pull: { ...report, previous: true },
      },
    });
    const reviewing = deferred<PullReviewResult>();
    summarise.mockReturnValueOnce(reviewing.promise);
    await controller.open(pr);
    expect(state()?.outdatedHead).toBe(outdatedHead);
    if (!auto || !newHead) {
      expect(summarise).not.toHaveBeenCalled();
      expect(state()?.report?.previous).toBe(true);
      void controller.pullReviews.value?.review(pr.number);
    }
    expect(summarise).toHaveBeenCalledTimes(1);
    expect(summarise.mock.lastCall?.[6]).toMatchObject({
      fresh: false,
      snapshot: "snapshot-new",
    });
    expect(
      controller.fileReviews.value?.completed.get("a.ts")?.report.previous,
    ).toBe(true);
    expect(state()?.report).toBeUndefined();
    reviewing.resolve({ ...report, revision: "new", headCommit });
    await vi.waitFor(() => expect(state()?.report).toEqual(report));
    expect(state()?.outdatedHead).toBeUndefined();
    controller.close();
    // A settings-only fallback is not evidence that the head changed.
    getDetails.mockResolvedValue({
      ...data("new"),
      headCommit,
      cached: { files: [], pull: { ...report, previous: true } },
    });
    await controller.open(pr);
    expect(summarise).toHaveBeenCalledTimes(1);
  },
);

it("keeps the out-of-date notice when the saved report is unavailable and a manual retry fails or is cancelled", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoReviewNewHead = false;
  const outdatedHead = "a".repeat(40);
  getDetails.mockResolvedValue({
    ...data("new"),
    headCommit: "b".repeat(40),
    cached: { files: [], outdatedHead },
  });
  await controller.open(pr);
  expect(summarise).not.toHaveBeenCalled();
  const reviews = controller.pullReviews.value;
  assert.isDefined(reviews);
  summarise.mockRejectedValueOnce(new Error("Review failed"));
  await reviews.review(pr.number);
  expect(reviews.states.get(pr.number)).toMatchObject({
    outdatedHead,
    error: "Review failed",
  });
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(pending.promise);
  controller.selectedFile.value = "a.ts";
  const retry = reviews.review(pr.number);
  expect(controller.selectedFile.value).toBeUndefined();
  controller.cancelReview(pr.number);
  pending.resolve(report);
  await retry;
  expect(reviews.states.get(pr.number)?.outdatedHead).toBe(outdatedHead);
  expect(reviews.states.get(pr.number)?.report).toBeUndefined();
});

it("shows the reviewed head when opening a stale PR mid-review without restoring its old rating", async () => {
  const { controller, getDetails, summarise } = launch();
  const reviewing = deferred<PullReviewResult>();
  const outdatedHead = "a".repeat(40);
  const headCommit = "b".repeat(40);
  summarise.mockReturnValueOnce(reviewing.promise);
  getDetails.mockResolvedValue({
    ...data("new"),
    headCommit,
    cached: { files: [], outdatedHead, pull: { ...report, previous: true } },
  });
  const reviews = controller.pullReviews.value;
  assert.isDefined(reviews);
  const running = reviews.review(pr.number);
  await controller.open(pr);
  expect(reviews.states.get(pr.number)?.outdatedHead).toBe(outdatedHead);
  expect(reviews.states.get(pr.number)?.report).toBeUndefined();
  reviewing.resolve({ ...report, revision: "new", headCommit });
  await running;
  expect(reviews.states.get(pr.number)?.outdatedHead).toBeUndefined();
});

it.each([true, false])(
  "opening a pushed PR retires work on the old revision (re-review enabled: %s)",
  async (enabled) => {
    const { controller, prefs, getDetails, summarise } = launch();
    prefs.autoReviewNewHead = enabled;
    const old = "a".repeat(40),
      head = "b".repeat(40);
    const first = deferred<PullReviewResult>(),
      replacement = deferred<PullReviewResult>();
    summarise
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(replacement.promise);
    const reviews = controller.pullReviews.value;
    assert.isDefined(reviews);
    const running = reviews.review(pr.number);
    await vi.waitFor(() => expect(summarise).toHaveBeenCalledOnce());
    summarise.mock.calls[0][7]?.({
      kind: "files-listed",
      revision: old,
      total: 1,
    });
    getDetails.mockResolvedValue({
      ...data(head),
      headCommit: head,
      cached: {
        pull: { ...report, previous: true },
        outdatedHead: old,
        files: [],
      },
    });
    await controller.open(pr);
    expect(summarise.mock.calls[0][2].aborted).toBe(true);
    first.resolve({ ...report, revision: old });
    await running;
    expect(reviews.states.get(pr.number)?.outdatedHead).toBe(old);
    expect(summarise).toHaveBeenCalledTimes(enabled ? 2 : 1);
    if (enabled) {
      expect(summarise.mock.calls[1][6]).toMatchObject({
        fresh: false,
        snapshot: `snapshot-${head}`,
      });
      replacement.resolve({ ...report, revision: head, headCommit: head });
      await vi.waitFor(() =>
        expect(reviews.states.get(pr.number)?.outdatedHead).toBeUndefined(),
      );
    } else expect(reviews.states.get(pr.number)?.report?.previous).toBe(true);
  },
);

it("acts on a stale saved head even if a metadata refresh replaces the first open", async () => {
  const { controller, api, getDetails, summarise } = launch();
  const old = "a".repeat(40),
    head = "b".repeat(40);
  const first = deferred<ReviewedPullDetails>(),
    review = deferred<PullReviewResult>();
  getDetails.mockReturnValueOnce(first.promise).mockResolvedValue({
    ...data(head),
    headCommit: head,
    cached: {
      pull: { ...report, previous: true },
      outdatedHead: old,
      files: [],
    },
  });
  summarise.mockReturnValueOnce(review.promise);
  await vi.waitFor(() =>
    expect(controller.pullQueue.value?.busy.value).toBeUndefined(),
  );
  const opening = controller.open(pr);
  vi.mocked(api.getOpenPull).mockResolvedValueOnce({ ...pr, title: "Updated" });
  await controller.pullQueue.value?.refresh(pr.number);
  first.resolve(data(old));
  await opening;
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.outdatedHead,
  ).toBe(old);
  expect(summarise).toHaveBeenCalledOnce();
  expect(summarise.mock.calls[0][6]?.snapshot).toBe(`snapshot-${head}`);
  review.resolve({ ...report, revision: head, headCommit: head });
});

it("does not restore a stale commit pill when opening details races a new queue review", async () => {
  const { controller, getDetails, summarise, prefs } = launch();
  prefs.autoSummarise = false;
  const headCommit = "f".repeat(40);
  const stale = {
    ...data("tip"),
    headCommit,
    cached: { files: [], commits: [{ id: headCommit, report }] },
  };
  const waiting = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(waiting.promise).mockResolvedValueOnce({
    ...data("tip"),
    headCommit,
    cached: { files: [], pull: report, commitHistory: stale.cached.commits },
  });

  const opening = controller.open(pr);
  summarise.mockResolvedValueOnce({ ...report, revision: "tip", headCommit });
  await controller.pullReviews.value?.review(pr.number);
  waiting.resolve(stale);
  await opening;
  expect(controller.commitReviews.value?.current.report).toBeUndefined();
  expect(controller.commitReviews.value?.history).toEqual(stale.cached.commits);
  expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
    report,
  );
});

it("does not cancel a running commit retry when delayed details contain its earlier error", async () => {
  const { controller, getDetails, summarise, prefs } = launch();
  prefs.autoSummarise = false;
  const head = "e".repeat(40);
  getDetails.mockResolvedValueOnce({ ...data("tip"), headCommit: head });
  await controller.open(pr);
  summarise.mockRejectedValueOnce(new Error("Earlier failure"));
  const commits = controller.commitsByPull.get(pr.number);
  assert.isDefined(commits);
  await commits.review();
  await vi.waitFor(() => expect(commits.current.error).toBe("Earlier failure"));
  const stale = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(stale.promise);
  const opening = controller.open(pr);
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(pending.promise);
  const retry = commits.review();
  stale.resolve({
    ...data("tip"),
    headCommit: head,
    cached: { files: [], commits: [{ id: head, error: "Earlier failure" }] },
  });
  await opening;
  expect(commits.current.phase).toBe("running");
  expect(summarise.mock.lastCall?.[2].aborted).toBe(false);
  pending.resolve({ ...report, revision: head });
  await retry;
  expect(commits.current.report).toEqual(report);
});
