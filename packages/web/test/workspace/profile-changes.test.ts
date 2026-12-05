import type {
  PullReport,
  PullReviewResult,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import { descriptionKey } from "@workspace/core/pull-details";
import { ReviewCache } from "@workspace/core/review-cache";
import { assert, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { summariseFileReviews } from "../../src/review/files/file-list";
import {
  currentDescriptionStatus,
  reviewableDescriptionKey,
} from "../../src/review/overview/pull-reviews";
import { data, deferred, launch, pr, repo, report } from "./fixture";

it("stops workspace reads and reviews when GitHub rejects the model account", async () => {
  const { controller, session, summarise, api } = launch();
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValueOnce(pending.promise);
  await controller.open(pr);
  const signal = summarise.mock.calls[0][2];
  const requests = vi.mocked(api.listPullRequests).mock.calls.length;
  session.status = { mode: "github", needsReconnect: true };
  expect(signal.aborted).toBe(true);
  expect(controller.pullReviews.value).toBeUndefined();
  expect(controller.selected.value).toBeUndefined();
  expect(api.listPullRequests).toHaveBeenCalledTimes(requests);
  pending.resolve(report);
});

it("keeps the saved pane ratings after a guidance edit and on reopen, without starting a review", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  const cache = new ReviewCache();
  const head = "a".repeat(40);
  const pull = { ...data(head), headCommit: head, description: "New API" };
  const key = descriptionKey(pull);
  assert.isDefined(key);
  const saved = cache.beginPull(repo, pr.number, pull);
  saved.saveFile({
    path: "a.ts",
    fingerprint: "patch",
    report: { ...report, findings: [] },
  });
  saved.savePull({
    ...report,
    coverage: { listed: 1, reviewed: 1, partialDiffs: 0, listTruncated: false },
    descriptionCheck: { key, verdict: "Clear" },
  });
  cache.saveCommit(repo, pr.number, head, report, { revision: head });
  getDetails.mockImplementation(async () => ({
    ...cache.restoreDisplayed(
      repo,
      pr.number,
      pull,
      undefined,
      "medium",
      prefs.reviewGuidance,
    ),
    descriptionKey: key,
  }));
  prefs.autoReviewDescription = true;
  await controller.open(pr);
  prefs.reviewGuidance = "Explain the migration.";
  await vi.waitFor(() =>
    expect(controller.details.value?.cached?.pull?.previous).toBe(true),
  );
  function expectSavedRatings() {
    const state = controller.pullReviews.value?.states.get(pr.number);
    expect(state?.level).toBe(report.level);
    expect(state?.outdatedHead).toBeUndefined();
    expect(currentDescriptionStatus(state, key)).toBe("Clear");
    expect(reviewableDescriptionKey(state, key)).toBeUndefined();
    expect(
      summariseFileReviews(
        pull.files.items,
        controller.fileReviews.value?.completed,
        head,
      ),
    ).toMatchObject({
      reviewed: 1,
      highest: report.level,
    });
    expect(controller.commitReviews.value?.current.report?.level).toBe(
      report.level,
    );
    expect(summarise).not.toHaveBeenCalled();
  }
  expectSavedRatings();
  controller.close();
  await controller.open(pr);
  expectSavedRatings();
});

it("does not retry a failed automatic review just because guidance changed", async () => {
  const { controller, prefs, summarise } = launch();
  summarise.mockRejectedValue(new Error("Review unavailable"));
  await controller.open(pr);
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.error).toBe(
      "Review unavailable",
    ),
  );
  prefs.reviewGuidance = "Explain the migration.";
  await vi.waitFor(() => expect(controller.details.value).toBeDefined());
  expect(summarise).toHaveBeenCalledOnce();
});

it("closes an open pane missing from the first complete list after changing review settings", async () => {
  const { controller, api, prefs } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  vi.mocked(api.getOpenPull).mockResolvedValueOnce(null);
  vi.mocked(api.listPullRequests).mockResolvedValueOnce({
    items: [],
    more: false,
  });
  prefs.reviewLength = "long";
  await vi.waitFor(() => expect(controller.selected.value).toBeUndefined());
  expect(controller.details.value).toBeUndefined();
});

it("does not start a review for a new head after the user has left its pane", async () => {
  const { controller, api, getDetails, summarise } = launch();
  getDetails.mockResolvedValue({
    ...data("a"),
    cached: { files: [], pull: report },
  });
  await controller.open(pr);
  const pushed = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(pushed.promise);
  await controller.pullQueue.value?.refresh(pr.number);
  const other = { ...pr, number: 8 };
  await controller.open(other);
  pushed.resolve(data("b"));
  await nextTick();
  vi.mocked(api.getOpenPull).mockResolvedValueOnce(null);
  await controller.pullQueue.value?.refresh(pr.number);
  expect(controller.selected.value?.number).toBe(other.number);
  expect(controller.details.value?.revision).toBe("a");
  expect(summarise).not.toHaveBeenCalled();
});

it("keeps a running PR and a manually queued commit on their original models when preferences change", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.concurrentReviews = 1;
  const models = useWorkspaceProfile().settings.models;
  const head = "b".repeat(40);
  getDetails.mockResolvedValue({ ...data("tip"), headCommit: head });
  const overall = deferred<PullReviewResult>();
  const commit = deferred<PullReviewResult>();
  summarise
    .mockReturnValueOnce(overall.promise)
    .mockReturnValueOnce(commit.promise);
  await controller.open(pr);
  const first = summarise.mock.calls[0];
  void controller.commitReviews.value?.review();
  models.github = "lead,second";
  expect(controller.pullReviews.value?.states.get(pr.number)?.phase).toBe(
    "files",
  );
  expect(first[2].aborted).toBe(false);
  first[7]?.({
    kind: "checking-description",
    key: "key",
    revision: "tip",
  });
  expect(controller.commitReviews.value?.current.phase).toBe("queued");
  overall.resolve({ ...report, revision: "tip", headCommit: head });
  await vi.waitFor(() =>
    expect(controller.commitReviews.value?.current.phase).toBe("running"),
  );
  models.github = "third";
  expect(
    summarise.mock.calls.map((call) => [call[3], call[4], call[2].aborted]),
  ).toEqual([
    [undefined, undefined, false],
    [{ commit: head }, undefined, false],
  ]);
  expect(getDetails).toHaveBeenCalledOnce();
  commit.resolve({ ...report, revision: head });
  await vi.waitFor(() =>
    expect(controller.commitReviews.value?.current.report).toMatchObject({
      ...report,
      previous: true,
    }),
  );
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.report,
  ).toMatchObject({ ...report, previous: true });
  await controller.pullReviews.value?.review(pr.number);
  expect(summarise.mock.calls.map((c) => c[4])).toEqual([
    undefined,
    undefined,
    "third",
  ]);
});

it("keeps manual file work and queued PRs, and captures the new panel for subsequent reviews", async () => {
  const { controller, prefs, summarise } = launch();
  prefs.autoSummarise = false;
  prefs.concurrentReviews = 1;
  const models = useWorkspaceProfile().settings.models;
  models.github = "original";
  await controller.open(pr);
  const change = {
    kind: "patch",
    path: "a.ts",
    status: "modified",
    patch: "+a",
    fingerprint: "a",
    partial: false,
  } as const;
  const file = { ...report, findings: [] };
  const pending = deferred<typeof file>();
  summarise.mockReturnValueOnce(pending.promise);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const running = files.review(change.path, change);
  const queued = controller.pullReviews.value?.review(8);
  models.github = "new,peer";
  expect(controller.fileReviews.value).toBe(files);
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  const next = controller.pullReviews.value?.review(9);
  pending.resolve(file);
  await Promise.all([running, queued, next]);
  expect(files.completed.get(change.path)?.report).toEqual({
    ...file,
    previous: true,
  });
  expect(summarise.mock.calls.map((c) => [c[1], c[4]])).toEqual([
    [7, "original"],
    [8, "original"],
    [9, "new,peer"],
  ]);
  summarise.mockResolvedValueOnce(file);
  await files.review(change.path, change);
  expect(summarise.mock.lastCall?.[4]).toBe("new,peer");
  expect(files.completed.get(change.path)?.report.previous).toBeUndefined();
});

it("reloads idle details for a model change but still drops pending work on sign-out", async () => {
  const { controller, prefs, session, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  const late = deferred<ReviewedPullDetails>();
  getDetails.mockReturnValueOnce(late.promise);
  useWorkspaceProfile().settings.models.github = "another-model";
  await nextTick();
  expect(getDetails).toHaveBeenLastCalledWith(
    repo,
    pr.number,
    "another-model",
    "medium",
    expect.any(AbortSignal),
    expect.any(Function),
  );
  expect(controller.selected.value?.number).toBe(pr.number);
  const active = deferred<PullReport>();
  summarise.mockReturnValueOnce(active.promise);
  const running = controller.pullReviews.value?.review(pr.number);
  session.status = { mode: "signed-out" };
  expect(summarise.mock.calls[0][2].aborted).toBe(true);
  late.resolve(data("old-repo"));
  active.resolve({ ...report, model: "stale" });
  await running;
  expect(controller.selected.value).toBeUndefined();
  expect(controller.details.value).toBeUndefined();
  expect(session.reviewModel).toBeUndefined();
  expect(summarise).toHaveBeenCalledOnce();
});
