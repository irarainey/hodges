import { expect, it, vi } from "vitest";
import { pr, setup } from "./fixture";

it("gives each refresh result its own dismissal timer without clearing change badges", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { api, queue } = setup();
  api.listPullRequests.mockResolvedValue({ items: [pr(1)], more: false });
  api.getOpenPull
    .mockResolvedValueOnce(pr(1))
    .mockResolvedValueOnce(pr(1, "pushed"));
  await queue.refresh();
  await queue.refresh(1);
  vi.advanceTimersByTime(3_000);
  expect(queue.notice.value?.text).toContain("No changes");
  await queue.refresh(1);
  vi.advanceTimersByTime(3_499);
  expect(queue.notice.value?.text).toContain("New commits");
  vi.advanceTimersByTime(1);
  expect(queue.notice.value).toBeUndefined();
  expect(queue.badges.value.get(1)).toBe("New commits");
});

it("cancels the timer when a notice is dismissed or the queue is disposed", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { api, queue } = setup();
  api.listPullRequests.mockResolvedValue({ items: [], more: false });
  await queue.refresh();
  await queue.refresh();
  expect(queue.notice.value?.text).toBe("0 new, 0 updated, 0 closed.");
  queue.dismissNotice();
  expect(queue.notice.value).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
  await queue.refresh();
  queue.dispose();
  expect(vi.getTimerCount()).toBe(0);
});
