import type { PullReport, PullReviewResult } from "@workspace/core/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { nextTick } from "vue";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { data, deferred, launch, pr, repo, report } from "./fixture";

it("polls only the selected repository at the saved interval without starting a review", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { controller, prefs, mountRepository, api, summarise, session } =
    launch();
  const other = "https://github.com/example/second";
  const settings = useWorkspaceProfile().settings;
  settings.repositories = [repo, other];
  const second = mountRepository(other);
  const list = vi.mocked(api.listPullRequests);
  const targets = () => list.mock.calls.map(([url]) => url);
  await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
  expect(targets()).toEqual([repo]);
  list.mockResolvedValueOnce({
    items: [{ ...pr, hasComments: true }],
    more: false,
  });
  await vi.advanceTimersByTimeAsync(1);
  expect(targets()).toEqual([repo, repo]);
  expect(controller.pullQueue.value?.items.value[0].hasComments).toBe(true);

  prefs.pullRefreshMinutes = 1;
  settings.selectedRepository = other;
  await vi.advanceTimersByTimeAsync(59_999);
  expect(targets()).toEqual([repo, repo, other]);
  await vi.advanceTimersByTimeAsync(1);
  expect(targets()).toEqual([repo, repo, other, other]);
  expect(second.pullQueue.value?.notice.value).toBeUndefined();
  prefs.autoRefreshPulls = false;
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(list).toHaveBeenCalledTimes(4);
  await second.pullQueue.value?.refresh();
  expect(list).toHaveBeenCalledTimes(5);
  prefs.autoRefreshPulls = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(list).toHaveBeenCalledTimes(6);
  session.status = { mode: "signed-out" };
  await vi.advanceTimersByTimeAsync(60_000);
  expect(list).toHaveBeenCalledTimes(6);
  expect(summarise).not.toHaveBeenCalled();
});

it("keeps known and newly listed rows during a throttle, then resumes from page one", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { controller, prefs, api } = launch();
  prefs.autoSummarise = false;
  prefs.pullRefreshMinutes = 1;
  await vi.advanceTimersByTimeAsync(0);
  await controller.open(pr);
  const list = vi.mocked(api.listPullRequests);
  const extra = { ...pr, number: 8 };
  list.mockResolvedValueOnce({
    items: [extra],
    more: true,
    retryAfterMs: 180_000,
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(controller.pullQueue.value?.items.value).toEqual([pr, extra]);
  expect(controller.selected.value?.number).toBe(pr.number);
  expect(controller.pullQueue.value?.error.value?.message).toContain(
    "provider paused",
  );
  expect(api.getOpenPull).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(179_999);
  expect(list.mock.calls.map(([, page]) => page)).toEqual([1, 1]);
  await vi.advanceTimersByTimeAsync(1);
  expect(list.mock.calls.map(([, page]) => page)).toEqual([1, 1, 1]);
  expect(controller.pullQueue.value?.items.value).toEqual([pr]);
  expect(controller.pullQueue.value?.error.value).toBeUndefined();
});

it("doesn't overlap a slow poll or continue its pages after switching repositories", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { controller, prefs, mountRepository, api } = launch();
  prefs.pullRefreshMinutes = 1;
  const list = vi.mocked(api.listPullRequests);
  const pending = deferred<Awaited<ReturnType<typeof api.listPullRequests>>>();
  list.mockReturnValueOnce(pending.promise);
  await vi.advanceTimersByTimeAsync(3 * 60_000);
  expect(list).toHaveBeenCalledTimes(2);
  await controller.pullQueue.value?.refresh();
  expect(list).toHaveBeenCalledTimes(2);
  const other = "https://github.com/example/second";
  const settings = useWorkspaceProfile().settings;
  settings.repositories = [repo, other];
  settings.selectedRepository = other;
  mountRepository(other);
  pending.resolve({
    items: [{ ...pr, title: "Discard this stale page" }],
    more: true,
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(list.mock.calls.map(([url, page]) => [url, page])).toEqual([
    [repo, 1],
    [repo, 1],
    [other, 1],
    [other, 1],
  ]);
  expect(controller.pullQueue.value?.items.value).toEqual([pr]);
});

it("replaces an in-flight review once when Refresh PR detects a different head", async () => {
  const { controller, prefs, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  await controller.open(pr);
  expect(controller.details.value?.revision).toBe("a");
  expect(summarise).not.toHaveBeenCalled();

  // Enabling auto on the open PR starts a review which the changed head invalidates.
  const stale = deferred<PullReport>();
  summarise.mockReturnValueOnce(stale.promise);
  controller.selectedFile.value = "a.ts";
  prefs.autoSummarise = true;
  await nextTick();
  expect(summarise).toHaveBeenCalledOnce();
  expect(controller.selectedFile.value).toBe("a.ts");
  getDetails.mockResolvedValue(data("b"));
  summarise.mockResolvedValueOnce({ ...report, revision: "b" });
  await controller.pullQueue.value?.refresh(pr.number);
  expect(controller.selected.value?.headCommit).toBe("b");
  expect(controller.details.value?.revision).toBe("b");
  expect(summarise.mock.calls[0][2].aborted).toBe(true);
  stale.resolve(report);
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  await controller.pullQueue.value?.refresh(pr.number);
  expect(summarise).toHaveBeenCalledTimes(2);
  expect(summarise.mock.calls[1][6]).toMatchObject({
    fresh: false,
    snapshot: "snapshot-b",
  });
});

it.each([false, true])(
  "preserves a file pass on a wording edit but cancels it for a different comparison (retargeted: %s)",
  async (retargeted) => {
    const { controller, getDetails, api, summarise } = launch();
    const pending = deferred<PullReviewResult>();
    const original = { ...data("first"), headCommit: pr.headCommit };
    getDetails.mockResolvedValue(original);
    summarise.mockReturnValueOnce(pending.promise);
    await controller.open(pr);
    const call = summarise.mock.calls[0];
    call[7]?.({ kind: "files-listed", total: 2, revision: "first" });
    const title = "Reworded title";
    getDetails.mockResolvedValue({
      ...original,
      title,
      revision: retargeted ? "second" : "first",
    });
    vi.mocked(api.getOpenPull).mockResolvedValue({ ...pr, title });
    await controller.pullQueue.value?.refresh(pr.number);
    await vi.waitFor(() => expect(controller.details.value?.title).toBe(title));
    expect(call[2].aborted).toBe(retargeted);
    expect(controller.pullReviews.value?.states.get(pr.number)?.phase).toBe(
      retargeted ? undefined : "files",
    );
    pending.resolve({ ...report, revision: "first" });
    await nextTick();
    expect(summarise).toHaveBeenCalledOnce();
  },
);

it.each(["pane", "queue"])(
  "keeps the active %s review and file pane when the queue catches up to the displayed revision",
  async (origin) => {
    const { controller, api, getDetails, summarise } = launch();
    const pushed = { ...pr, headCommit: "b", version: "pushed" };
    getDetails.mockResolvedValue({
      ...data("b"),
      headCommit: "b",
      version: "pushed",
    });
    const pending = deferred<PullReviewResult>();
    summarise.mockReturnValue(pending.promise);
    if (origin === "queue") {
      void controller.pullReviews.value?.review(pr.number);
      await vi.waitFor(() => expect(summarise).toHaveBeenCalledOnce());
      summarise.mock.calls[0][7]?.({
        kind: "files-listed",
        revision: "b",
        total: 1,
      });
    }
    await controller.open(pr);
    controller.selectedFile.value = "a.ts";
    vi.mocked(api.getOpenPull).mockResolvedValue(pushed);
    await controller.pullQueue.value?.refresh(pr.number);
    expect(controller.selected.value?.headCommit).toBe("b");
    expect(controller.selectedFile.value).toBe("a.ts");
    expect(getDetails).toHaveBeenCalledOnce();
    expect(summarise).toHaveBeenCalledOnce();
    expect(summarise.mock.calls[0][2].aborted).toBe(false);
    pending.resolve({ ...report, revision: "b" });
  },
);

it.each(["single PR", "poll"])(
  "reloads an Azure description-only edit on %s refresh without starting or repeatedly invalidating a review",
  async (mode) => {
    const { controller, api, getDetails, summarise, prefs } = launch();
    prefs.autoSummarise = false;
    const prefix = "x".repeat(400);
    getDetails
      .mockResolvedValueOnce({
        ...data("a"),
        description: `${prefix}old`,
        descriptionVersion: "old",
      })
      .mockResolvedValue({
        ...data("a"),
        description: `${prefix}new`,
        descriptionVersion: "new",
      });
    await controller.open(pr);
    vi.mocked(api.getOpenPull).mockResolvedValue({
      ...pr,
      descriptionVersion: "new",
    });
    await controller.pullQueue.value?.refresh(
      mode === "single PR" ? pr.number : undefined,
    );
    expect(controller.details.value?.description).toBe(`${prefix}new`);
    await controller.pullQueue.value?.refresh();
    await controller.pullQueue.value?.refresh(pr.number);
    expect(getDetails).toHaveBeenCalledTimes(2);
    expect(summarise).not.toHaveBeenCalled();
  },
);

it.each(["single PR", "poll"])(
  "closes the selected PR and cancels its review when a %s refresh finds it closed",
  async (mode) => {
    const { controller, api, summarise } = launch();
    const pending = deferred<PullReviewResult>();
    summarise.mockReturnValueOnce(pending.promise);
    await controller.open(pr);
    controller.selectedFile.value = "a.ts";
    vi.mocked(api.getOpenPull).mockResolvedValueOnce(null);
    if (mode === "single PR") {
      await controller.pullQueue.value?.refresh(pr.number);
    } else {
      vi.mocked(api.listPullRequests).mockResolvedValueOnce({
        items: [],
        more: false,
      });
      await controller.pullQueue.value?.refresh(
        undefined,
        new AbortController().signal,
      );
    }
    pending.resolve({ ...report, revision: "a" });
    await nextTick();
    expect(controller.selected.value).toBeUndefined();
    expect(controller.details.value).toBeUndefined();
    expect(controller.selectedFile.value).toBeUndefined();
    expect(controller.pullReviews.value?.states.has(pr.number)).toBe(false);
    expect(summarise.mock.calls[0][2].aborted).toBe(true);
  },
);

it.each([
  [true, true],
  [true, false],
  [false, true],
])(
  "polls a new commit on the open PR (automatic reviews %s, re-review new head %s)",
  async (auto, newHead) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { controller, api, getDetails, prefs, summarise } = launch();
    prefs.autoSummarise = auto;
    prefs.autoReviewNewHead = newHead;
    getDetails.mockResolvedValueOnce({
      ...data("a"),
      cached: { files: [], pull: report },
    });
    await controller.open(pr);
    expect(summarise).not.toHaveBeenCalled();
    getDetails.mockResolvedValue(data("b"));
    summarise.mockResolvedValue({ ...report, revision: "b" });
    vi.mocked(api.listPullRequests).mockResolvedValue({
      items: [
        { ...pr, headCommit: "b" },
        { ...pr, number: 8 },
      ],
      more: false,
    });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(controller.details.value?.revision).toBe("b");
    expect(
      summarise.mock.calls.map((call) => [call[1], call[6]?.snapshot]),
    ).toEqual(auto && newHead ? [[pr.number, "snapshot-b"]] : []);
  },
);
