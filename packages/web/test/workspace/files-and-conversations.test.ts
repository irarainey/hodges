import type { CachedFileReport, PullReport } from "@workspace/core/contracts";
import { StaleFileDiffError } from "@workspace/core/repositories";
import { assert, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { data, deferred, launch, pr, report } from "./fixture";

it("keeps a standalone file review on a same-comparison title refresh", async () => {
  const { controller, api, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const result = { ...report, findings: [] };
  const pending = deferred<typeof result>();
  summarise.mockReturnValueOnce(pending.promise);
  const reviewing = files.review("a.ts", {
    path: "a.ts",
    status: "added",
    kind: "patch",
    fingerprint: "same",
    patch: "+fixture",
    partial: false,
  });
  const title = "Updated title";
  getDetails.mockResolvedValue({ ...data("a"), title });
  vi.mocked(api.getOpenPull).mockResolvedValue({ ...pr, title });
  await controller.pullQueue.value?.refresh(pr.number);
  expect(controller.details.value?.title).toBe(title);
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  pending.resolve(result);
  await reviewing;
  expect(controller.fileReviews.value?.completed.get("a.ts")?.report).toEqual(
    result,
  );
  expect(summarise).toHaveBeenCalledOnce();
});

it("does not reassess a changed file on opening it when new-head reviews are disabled", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoReviewNewHead = false;
  const file = {
    path: "a.ts",
    fingerprint: "old",
    report: { ...report, findings: [] },
  };
  getDetails.mockResolvedValue({
    ...data("b"),
    cached: { outdatedHead: "a", files: [file] },
  });
  await controller.open(pr);
  const reviews = controller.fileReviews.value;
  assert.isDefined(reviews);
  const change = {
    path: file.path,
    kind: "patch",
    patch: "+new",
    partial: false,
    fingerprint: "new",
    status: "modified",
  } as const;
  reviews.displayed(change);
  expect(reviews.completed.get(file.path)?.report.previous).toBe(true);
  expect(summarise).not.toHaveBeenCalled();
  const replacement = deferred<typeof file.report>();
  summarise.mockReturnValueOnce(replacement.promise);
  controller.selectedFile.value = file.path;
  const reviewing = reviews.review(file.path, change);
  expect(controller.selectedFile.value).toBe(file.path);
  reviews.displayed(change);
  expect(reviews.visibleFile(file.path)).toBeUndefined();
  expect(reviews.stateFor(file.path)?.kind).toBe("running");
  replacement.resolve(file.report);
  await reviewing;
  expect(controller.selectedFile.value).toBe(file.path);
  expect(reviews.completed.get(file.path)?.report).toEqual(file.report);
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([
    { path: file.path, fingerprint: "new" },
  ]);
});

it("reloads stale file evidence without resubmitting it or automatically reviewing the new diff", async () => {
  const { controller, api, getDetails, summarise } = launch();
  const path = "a.ts";
  const saved = {
    path,
    fingerprint: "old",
    report: { ...report, findings: [] },
  };
  const old = {
    path,
    kind: "patch",
    patch: "+old",
    fingerprint: "old",
    status: "modified",
    partial: false,
    revision: "a",
  } as const;
  const latest = { ...old, patch: "+new", fingerprint: "new", revision: "b" };
  const preview = vi
    .spyOn(api, "getFileChange")
    .mockResolvedValueOnce(old)
    .mockResolvedValueOnce(latest);
  getDetails
    .mockResolvedValueOnce({
      ...data("a"),
      cached: { pull: report, files: [saved] },
    })
    .mockRejectedValueOnce(new Error("Provider unavailable"))
    .mockResolvedValueOnce({ ...data("b"), cached: { files: [saved] } });
  await controller.open(pr);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const displayed = await files.preview(path);
  summarise.mockRejectedValueOnce(new StaleFileDiffError());
  await files.review(path, displayed);
  expect(files.stateFor(path)?.kind).toBe("stale");
  expect(files.visibleFile(path)?.report.previous).toBe(true);
  await files.review(path, displayed);
  await controller.refreshDetails(path);
  expect(controller.detailError.value).toBe("Provider unavailable");
  await controller.retryDetails();
  expect(controller.selectedFile.value).toBe(path);
  const current = controller.fileReviews.value;
  assert.isDefined(current);
  const updated = await current.preview(path);
  expect(updated).toEqual(latest);
  current.displayed(updated);
  expect(preview).toHaveBeenCalledTimes(2);
  expect(summarise).toHaveBeenCalledOnce();
  summarise.mockResolvedValueOnce(saved.report);
  await current.review(path, updated);
  expect(summarise.mock.calls.map((call) => call[3])).toEqual([
    { path, fingerprint: "old" },
    { path, fingerprint: "new" },
  ]);
});

it("refreshes the displayed head rather than marking a newly reviewed unchanged patch out of date", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const old = "a".repeat(40),
    pushed = "b".repeat(40);
  const path = "a.ts",
    fingerprint = "unchanged";
  const fresh = { ...report, reviewedHead: pushed, findings: [] };
  getDetails
    .mockResolvedValueOnce({
      ...data("old"),
      headCommit: old,
      cached: { pull: report, files: [] },
    })
    .mockResolvedValueOnce({
      ...data("new"),
      headCommit: pushed,
      cached: {
        pull: { ...report, previous: true },
        outdatedHead: old,
        files: [{ path, fingerprint, report: fresh }],
      },
    });
  await controller.open(pr);
  summarise.mockResolvedValueOnce(fresh);
  await controller.fileReviews.value?.review(path, {
    kind: "patch",
    path,
    fingerprint,
    status: "modified",
    patch: "+same",
    partial: false,
  });
  await vi.waitFor(() =>
    expect(controller.details.value?.headCommit).toBe(pushed),
  );
  expect(controller.fileReviews.value?.completed.get(path)?.report).toEqual(
    fresh,
  );
  expect(
    controller.pullReviews.value?.states.get(pr.number)?.outdatedHead,
  ).toBe(old);
  expect(summarise).toHaveBeenCalledOnce();
});

it("lists conversations by current review identity, not the file path or original commit", async () => {
  const { controller, prefs, getDetails } = launch();
  prefs.autoSummarise = false;
  const stable: CachedFileReport = {
    path: "a.ts",
    fingerprint: "unchanged",
    report: {
      level: "low",
      scores: fixtureScores(1),
      findings: [],
      summary: "A",
      chatId: "stable",
    },
  };
  const changed = {
    ...stable,
    path: "b.ts",
    report: { ...stable.report, chatId: "old-file" },
  };
  const first = {
    ...data("a"),
    headCommit: "a",
    files: {
      items: [stable, changed].map(({ path }) => ({
        path,
        status: "modified",
      })),
      truncated: false,
    },
    cached: {
      files: [stable, changed],
      pull: { ...report, chatId: "old-pr" },
      commits: [{ id: "a", report: { ...report, chatId: "old-commit" } }],
    },
  };
  getDetails.mockResolvedValueOnce(first);
  await controller.open(pr);
  expect(controller.currentChatIds.value).toEqual(
    new Set(["stable", "old-file", "old-pr", "old-commit"]),
  );
  getDetails.mockResolvedValueOnce({
    ...first,
    revision: "b",
    headCommit: "b",
    cached: {
      files: [
        stable,
        { ...changed, report: { ...changed.report, previous: true } },
      ],
      outdatedHead: "a",
      pull: { ...report, previous: true, chatId: "old-pr" },
      commitHistory: first.cached.commits,
      commits: [{ id: "b", report: { ...report, chatId: "current-commit" } }],
    },
  });
  await controller.open({ ...pr, headCommit: "b" });
  expect(controller.currentChatIds.value).toEqual(
    new Set(["stable", "current-commit"]),
  );
  controller.fileReviews.value?.completed.set(changed.path, {
    ...changed,
    fingerprint: "changed",
    report: { ...changed.report, chatId: "new-file" },
  });
  expect(controller.currentChatIds.value).toEqual(
    new Set(["stable", "new-file", "current-commit"]),
  );
  controller.close();
  expect(controller.currentChatIds.value).toBeUndefined();
});

it("allows questions on a saved file review after checking its diff and source head", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const head = "a".repeat(40);
  const revision = JSON.stringify([head, "b".repeat(40)]);
  const saved = {
    path: "a.ts",
    fingerprint: "saved-patch",
    report: {
      ...report,
      findings: [],
      chatId: "saved-chat",
      reviewedHead: head,
      previous: true as const,
    },
  };
  getDetails.mockResolvedValue({
    ...data(revision),
    headCommit: head,
    cached: { files: [saved] },
  });
  await controller.open(pr);
  const files = controller.fileReviews.value;
  assert.isDefined(files);
  const change = {
    path: saved.path,
    kind: "patch" as const,
    fingerprint: saved.fingerprint,
    status: "added",
    patch: "+added",
    partial: false,
    revision,
  };
  const id = saved.report.chatId;
  files.displayed({ ...change, revision: "earlier-comparison" });
  expect(controller.currentChatIds.value?.has(id)).toBe(false);
  files.displayed(change);
  expect(controller.currentChatIds.value?.has(id)).toBe(true);
  files.noteDiscussion(id);
  expect(files.discussionId(saved.path)).toBe(id);
  expect(files.visibleFile(saved.path)?.report.previous).toBe(true);
  expect(summarise).not.toHaveBeenCalled();

  files.displayed({ ...change, fingerprint: "different-patch" });
  expect(controller.currentChatIds.value?.has(id)).toBe(false);
  expect(files.discussionId(saved.path)).toBeUndefined();
  files.completed.set(saved.path, {
    ...saved,
    report: { ...saved.report, reviewedHead: "c".repeat(40) },
  });
  files.displayed(change);
  expect(controller.currentChatIds.value?.has(id)).toBe(false);
});

it("clears previous file results on a fresh review and ignores stale progress after cancellation", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const cached: CachedFileReport = {
    path: "a.ts",
    fingerprint: "old",
    report: {
      summary: "Changed job handling.",
      level: "risky",
      scores: fixtureScores(3),
      findings: [
        {
          area: "correctness",
          kind: "failure",
          side: "after",
          startLine: 1,
          endLine: 1,
          comment: "The job remains pending.",
        },
      ],
    },
  };
  getDetails.mockResolvedValue({
    ...data("a"),
    cached: { pull: report, files: [cached] },
  });
  await controller.open(pr);
  const host = deferred<PullReport>();
  summarise.mockReturnValueOnce(host.promise);
  const reviews = controller.pullReviews.value;
  controller.selectedFile.value = cached.path;
  const reviewing = reviews?.review(pr.number);
  expect(controller.selectedFile.value).toBeUndefined();
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  const row = () => controller.fileReviews.value?.completed.get(cached.path);
  progress({ kind: "file-start", revision: "older", path: cached.path });
  expect(row()).toBeUndefined();
  expect(summarise.mock.lastCall?.[6]?.fresh).toBe(true);
  progress({ kind: "file-start", revision: "a", path: cached.path });
  reviews?.cancel(pr.number);
  host.resolve(report);
  await reviewing;
  expect(row()).toBeUndefined();
});

it("keeps the selected file and saved results when an overview-only review is cancelled or fails", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const file = {
    path: "a.ts",
    fingerprint: "a",
    report: { ...report, findings: [] },
  };
  getDetails.mockResolvedValue({
    ...data("a"),
    cached: { pull: report, files: [file] },
  });
  await controller.open(pr);
  controller.selectedFile.value = file.path;
  const reviews = controller.pullReviews.value;
  assert.isDefined(reviews);
  const host = deferred<PullReport>();
  summarise.mockReturnValueOnce(host.promise);
  const pending = reviews.review(pr.number, "manual", "overview");
  expect(summarise.mock.lastCall?.[6]).toMatchObject({
    overviewOnly: true,
    fresh: false,
  });
  expect(reviews.states.get(pr.number)).toMatchObject({
    phase: "running",
    overviewOnly: true,
    files: undefined,
  });
  const progress = summarise.mock.lastCall?.[7];
  assert.isDefined(progress);
  progress({
    kind: "synthesis",
    revision: "a",
    groups: { completed: 2, total: 5 },
  });
  expect(reviews.states.get(pr.number)).toMatchObject({
    report,
    overviewGroups: { completed: 2, total: 5 },
  });
  controller.cancelReview(pr.number);
  progress({
    kind: "synthesis",
    revision: "a",
    groups: { completed: 3, total: 5 },
  });
  expect(reviews.states.get(pr.number)?.overviewGroups).toBeUndefined();
  expect(summarise.mock.lastCall?.[2].aborted).toBe(true);
  host.resolve({ ...report, summary: "Cancelled result." });
  await pending;
  summarise.mockRejectedValueOnce(new Error("Missing file evidence"));
  await reviews.review(pr.number, "manual", "overview");
  expect(reviews.states.get(pr.number)).toMatchObject({
    report,
    overviewError: "Missing file evidence",
    phase: undefined,
  });
  expect(controller.selectedFile.value).toBe(file.path);
  expect(controller.fileReviews.value?.completed.get(file.path)).toEqual(file);
});

it.each([true, false])(
  "leaves overview regeneration manual after a file rerun (overview still current: %s)",
  async (overviewCurrent) => {
    const { controller, prefs, getDetails, summarise } = launch();
    prefs.autoSummarise = true;
    getDetails.mockResolvedValue({
      ...data("a"),
      cached: { pull: report, files: [] },
    });
    await controller.open(pr);
    expect(summarise).not.toHaveBeenCalled();
    summarise.mockResolvedValueOnce({
      level: report.level,
      scores: report.scores,
      summary: report.summary,
      findings: [],
      ...(overviewCurrent && { overviewCurrent: true as const }),
    });
    await controller.fileReviews.value?.review("a.ts", {
      path: "a.ts",
      kind: "patch",
      status: "modified",
      patch: "a",
      fingerprint: "a",
      partial: false,
    });
    const state = controller.pullReviews.value?.states.get(pr.number);
    expect(state?.report).toEqual(
      overviewCurrent ? report : { ...report, previous: true },
    );
    expect(state?.error ?? state?.overviewError).toBeUndefined();
    expect(summarise.mock.calls.map((call) => call[3]?.path)).toEqual(["a.ts"]);
  },
);
