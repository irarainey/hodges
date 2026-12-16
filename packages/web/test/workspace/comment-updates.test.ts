import { assert, expect, it, onTestFinished, vi } from "vitest";
import { data, launch, pr } from "./fixture";

it("refreshes comments for the open PR only on explicit refresh, even with unchanged metadata", async () => {
  const { controller, prefs, api } = launch();
  prefs.autoSummarise = false;
  const queue = controller.pullQueue.value;
  assert.isDefined(queue);
  await vi.waitFor(() => expect(queue.busy.value).toBeUndefined());
  await controller.open(pr);
  const initial = queue.commentRefresh.value;
  vi.mocked(api.getOpenPull).mockResolvedValueOnce({ ...pr, number: 10 });
  await queue.refresh(10);
  await queue.refresh(undefined, new AbortController().signal);
  expect(queue.commentRefresh.value).toBe(initial);
  await queue.refresh(pr.number);
  expect(queue.commentRefresh.value).toBe(initial + 1);
  await queue.refresh();
  expect(queue.commentRefresh.value).toBe(initial + 2);
});

it("pulses only for confirmed increases on my PRs, independently of opening them", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { controller, prefs, api, getDetails, summarise } = launch();
  prefs.autoSummarise = false;
  const queue = controller.pullQueue.value;
  assert.isDefined(queue);
  await vi.waitFor(() => expect(queue.busy.value).toBeUndefined());
  const { recent, unread } = controller.commentUpdates;
  const own = { ...pr, authoredByMe: true, hasComments: true, commentCount: 1 };
  const peer = { ...own, number: 8, authoredByMe: false };
  const unknown = { ...own, number: 9, authoredByMe: undefined };
  const second = { ...own, number: 10, commentCount: 0, hasComments: false };
  const pulls = vi.mocked(api.listPullRequests);
  pulls.mockResolvedValueOnce({
    items: [own, peer, unknown, second],
    more: false,
  });
  await queue.refresh();
  expect(recent.size).toBe(0);
  expect(unread.size).toBe(0);

  pulls.mockResolvedValueOnce({
    items: [own, peer, unknown, second].map((p) => ({
      ...p,
      commentCount: 2,
      hasComments: true,
    })),
    more: false,
  });
  await queue.refresh(undefined, new AbortController().signal);
  expect([...unread]).toEqual([own.number, second.number]);
  expect([...recent.keys()]).toEqual([...unread]);
  vi.advanceTimersByTime(10_000);
  expect(recent.size).toBe(0);
  expect(unread.size).toBe(2);

  getDetails.mockResolvedValue({
    ...data("a"),
    authoredByMe: true,
    hasComments: true,
    commentCount: 2,
  });
  await controller.open(own);
  expect([...unread]).toEqual([second.number]);
  getDetails.mockResolvedValue({
    ...data("a"),
    authoredByMe: true,
    hasComments: true,
    commentCount: 3,
  });
  await controller.refreshDetails();
  expect(recent.has(own.number)).toBe(true);
  expect(unread.has(own.number)).toBe(false);
  vi.advanceTimersByTime(8_000);
  vi.mocked(api.getOpenPull).mockResolvedValue({ ...own, commentCount: 4 });
  await queue.refresh(own.number);
  vi.advanceTimersByTime(2_000);
  expect(recent.has(own.number)).toBe(true);
  await queue.refresh(own.number);
  vi.advanceTimersByTime(8_000);
  expect(recent.size).toBe(0);
  vi.mocked(api.getOpenPull).mockResolvedValue(null);
  await queue.refresh(second.number);
  expect(unread.size).toBe(0);
  expect(summarise).not.toHaveBeenCalled();
});

it("does not mistake an unavailable count or a decrease for new comments", async () => {
  const { controller, api } = launch();
  const queue = controller.pullQueue.value;
  assert.isDefined(queue);
  await vi.waitFor(() => expect(queue.busy.value).toBeUndefined());
  const own = { ...pr, authoredByMe: true, hasComments: true };
  for (const commentCount of [undefined, 5, undefined, 5, 3]) {
    vi.mocked(api.getOpenPull).mockResolvedValue({ ...own, commentCount });
    await queue.refresh(pr.number);
    expect(controller.commentUpdates.unread.size).toBe(0);
  }
  vi.mocked(api.getOpenPull).mockResolvedValue({ ...own, commentCount: 4 });
  await queue.refresh(pr.number);
  expect([...controller.commentUpdates.unread]).toEqual([pr.number]);
});
