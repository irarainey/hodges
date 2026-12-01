import type {
  PullReport,
  PullReviewResult,
  ReviewedPullDetails,
} from "@workspace/core/contracts";
import { assert, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { data, deferred, launch, pr, repo, report } from "./fixture";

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
    report,
    key: "key",
    headCommit: head,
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
