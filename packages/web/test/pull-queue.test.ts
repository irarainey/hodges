import type { ApiClient } from "@workspace/core/contracts";
import {
  type PullSummary,
  queueItem,
  queueReview,
  RepositoryAccessError,
} from "@workspace/core/repositories";
import type { PullFilterTag } from "@workspace/core/workspace-preferences";
import { expect, it, onTestFinished, vi } from "vitest";
import { shallowRef } from "vue";
import { fixtureScores } from "../../core/test/risk-fixture";
import { checkPullPage } from "../src/api/review-payload";
import { createPullQueue } from "../src/review/pull-queue";
import { queueAssessment } from "../src/review/queue-assessments";

const pr = (number: number, headCommit = "a"): PullSummary => ({
  number,
  title: `Change ${number}`,
  author: "Reviewer",
  source: "topic",
  target: "main",
  headCommit,
});
function setup(selected?: () => PullSummary | undefined) {
  const api = {
    listPullRequests: vi.fn<ApiClient["listPullRequests"]>(),
    getOpenPull: vi.fn<ApiClient["getOpenPull"]>(),
  };
  const changed = vi.fn();
  const tags = shallowRef<PullFilterTag[]>([]);
  const queue = createPullQueue(
    api,
    "repo",
    "model",
    "medium",
    changed,
    {
      read: () => tags.value,
      save: async (next) => {
        tags.value = next;
      },
    },
    selected,
  );
  return { api, queue, changed };
}

it("projects the overview and description onto a PR card without exposing review text", () => {
  const report = {
    level: "dangerous" as const,
    scores: fixtureScores(4),
    summary: "Private overview.",
    descriptionCheck: { key: "private-key", verdict: "Incorrect" as const },
  };
  const projection = queueReview(report);
  expect(JSON.stringify(projection)).not.toMatch(/private/i);
  const risky = { ...pr(1), ...projection };
  expect(queueAssessment(risky)).toMatchObject({
    level: "dangerous",
    description: "Incorrect",
  });
  expect(queueReview({ ...report, previous: true }).descriptionStatus).toBe(
    "Out of date",
  );
  expect(
    queueReview({
      ...report,
      descriptionCheck: { key: "k", verdict: null, timedOut: true },
    }).descriptionStatus,
  ).toBe("Timed out");
  expect(() =>
    checkPullPage({
      items: [
        { ...risky, ...JSON.parse('{"descriptionStatus":"unexpected"}') },
      ],
      more: false,
    }),
  ).toThrow("Invalid PR description check");
});

it("replaces a queued verdict with live PR progress and checks it against the selected description", () => {
  const item = {
    ...pr(1),
    reviewLevel: "risky" as const,
    descriptionStatus: "Misleading" as const,
  };
  expect(
    queueAssessment(item, { run: Symbol(), phase: "files" }),
  ).toMatchObject({ level: undefined, description: undefined });
  const report = {
    level: "low" as const,
    scores: fixtureScores(1),
    summary: "Saved overview.",
  };
  const details = { description: "Current text", descriptionKey: "now" };
  expect(
    queueAssessment(
      item,
      { report, phase: "description", checkingDescriptionKey: "now" },
      details,
    ),
  ).toMatchObject({ level: "low", description: "Checking" });
  const stale = {
    ...report,
    descriptionCheck: { key: "then", verdict: "Incorrect" as const },
  };
  const row = queueAssessment(item, { report: stale }, details);
  expect(row.description).toBe("Out of date");
});

it("filters across loaded pages, combining field types and allowing alternatives within a field", async () => {
  const { api, queue, changed } = setup();
  onTestFinished(queue.dispose);
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  onTestFinished(() => info.mockRestore());
  const author = "private-author";
  const title = "Private-roadmap update";
  const first = { ...pr(970316), author, title, draft: true as const };
  const other = { ...pr(970317), title, draft: true as const };
  const ready = { ...pr(970318), author, title };
  api.listPullRequests
    .mockResolvedValueOnce({ items: [first, other], more: true })
    .mockResolvedValueOnce({ items: [ready], more: false });
  await queue.refresh();

  queue.setTags([
    { field: "title", value: "private-ROADMAP" },
    { field: "author", value: author },
  ]);
  expect(queue.filteredItems.value).toEqual([first, ready]);
  queue.setTags([...queue.tags.value, { field: "state", value: "Not draft" }]);
  expect(queue.filteredItems.value).toEqual([ready]);
  queue.setTags([
    { field: "number", value: ready.number },
    { field: "number", value: first.number },
    { field: "state", value: "Draft" },
  ]);
  expect(queue.filteredItems.value).toEqual([first]);
  api.getOpenPull.mockResolvedValue({ ...first, draft: undefined });
  await queue.refresh(first.number);
  expect(queue.filteredItems.value).toEqual([]);
  queue.setTags([]);
  expect(queue.filteredItems.value.map((item) => item.number)).toEqual([
    first.number,
    other.number,
    ready.number,
  ]);
  expect(changed).not.toHaveBeenCalled();
  expect(api.listPullRequests).toHaveBeenCalledTimes(2);
  const logs = JSON.stringify(info.mock.calls);
  expect(logs).toContain("filterPullQueue");
  expect(logs).not.toMatch(/private-|97031/i);
});

it("combines overview risk levels and distinguishes unreviewed, partially reviewed and unrated PRs", async () => {
  const { queue, api } = setup();
  onTestFinished(queue.dispose);
  api.listPullRequests.mockResolvedValueOnce({
    items: [
      pr(1),
      { ...pr(2), partiallyReviewed: true },
      { ...pr(3), reviewLevel: "unrated" },
      { ...pr(4), reviewLevel: "risky" },
      { ...pr(5), reviewLevel: "dangerous" },
    ],
    more: false,
  });
  await queue.refresh();
  await queue.setTags([
    { field: "risk", value: "Risky" },
    { field: "risk", value: "Dangerous" },
  ]);
  expect(queue.filteredItems.value.map((item) => item.number)).toEqual([4, 5]);
  await queue.setTags([{ field: "risk", value: "Not reviewed" }]);
  expect(queue.filteredItems.value.map((item) => item.number)).toEqual([1]);
});

it.each(["manual", "poll"])(
  "keeps all active filters across a %s list refresh, even through zero matches",
  async (mode) => {
    const { api, queue } = setup();
    onTestFinished(queue.dispose);
    const poll = mode === "poll" ? new AbortController().signal : undefined;
    const approved = { ...pr(1), approvedByMe: true };
    api.listPullRequests.mockResolvedValueOnce({
      items: [approved],
      more: false,
    });
    await queue.refresh();
    queue.setTags([
      { field: "author", value: approved.author },
      { field: "approval", value: "Approved" },
    ]);
    const filters = [...queue.tags.value];
    api.listPullRequests.mockResolvedValueOnce({ items: [pr(1)], more: false });
    await queue.refresh(undefined, poll);
    expect(queue.tags.value).toEqual(filters);
    expect(queue.filteredItems.value).toEqual([]);
    const newMatch = { ...approved, number: 2 };
    api.listPullRequests
      .mockResolvedValueOnce({
        items: [pr(1), { ...approved, number: 3, author: "Another author" }],
        more: true,
      })
      .mockResolvedValueOnce({ items: [newMatch], more: false });
    await queue.refresh(undefined, poll);
    expect(queue.tags.value).toEqual(filters);
    expect(queue.filteredItems.value).toEqual([newMatch]);
  },
);

it("flags a GitHub description edit past character 3200 even when the head is unchanged", async () => {
  const { api, queue, changed } = setup();
  const item = (ending: string) =>
    queueItem(
      {
        number: 2,
        title: "PR",
        head: { ref: "topic", sha: "tip" },
        base: { ref: "main" },
        body: "x".repeat(3200) + ending,
      },
      true,
    );
  api.listPullRequests.mockResolvedValue({
    items: [await item("first")],
    more: false,
  });

  await queue.refresh();
  const edited = await item("second");
  api.getOpenPull.mockResolvedValue(edited);
  await queue.refresh(2);
  expect(queue.badges.value.get(2)).toBe("Updated");
  expect(changed).toHaveBeenCalledWith(2, edited, "Updated");
  queue.dispose();
});

it("hides only my confirmed approvals and leaves unverified PRs visible", async () => {
  const { api, queue, changed } = setup();
  onTestFinished(queue.dispose);
  const approved = { ...pr(1), approvedByMe: true };
  const other = { ...pr(2), approvedByMe: false };
  const unknown = pr(3);
  api.listPullRequests.mockResolvedValue({
    items: [approved, other, unknown],
    more: false,
  });
  await queue.refresh();
  queue.setTags([{ field: "approval", value: "Unapproved" }]);
  expect(queue.filteredItems.value).toEqual([other, unknown]);
  queue.setTags([{ field: "approval", value: "Approved" }]);
  expect(queue.filteredItems.value).toEqual([approved]);
  api.getOpenPull.mockResolvedValueOnce({ ...approved, approvedByMe: false });
  await queue.refresh(1);
  queue.applyFeedback(approved, { approvedByMe: true });
  expect(queue.filteredItems.value).toEqual([]);
  expect(changed).not.toHaveBeenCalled();
});

it("compares all pages by PR number and source commit, not page position", async () => {
  const { api, queue, changed } = setup();
  api.listPullRequests
    .mockResolvedValueOnce({ items: [pr(3), pr(2)], more: true })
    .mockResolvedValueOnce({ items: [pr(1)], more: false })
    .mockResolvedValueOnce({ items: [pr(4), pr(3)], more: true })
    .mockResolvedValueOnce({ items: [pr(1, "pushed")], more: false });
  await queue.refresh();
  expect(queue.badges.value.size).toBe(0);
  await queue.refresh();
  expect(api.listPullRequests.mock.calls.map(([, page]) => page)).toEqual([
    1, 2, 1, 2,
  ]);
  expect(queue.items.value.map((p) => p.number)).toEqual([4, 3, 1]);
  expect([...queue.badges.value]).toEqual([
    [1, "New commits"],
    [4, "New PR"],
  ]);
  expect(changed.mock.calls).toEqual([
    [2],
    [1, pr(1, "pushed"), "New commits"],
  ]);
  expect(queue.notice.value?.text).toBe("1 new, 1 updated, 1 closed.");
  expect(api.getOpenPull).not.toHaveBeenCalled();
});

it("confirms a selected PR missing between pages and keeps the pane on a failed confirmation", async () => {
  const open = pr(2);
  const { queue, api, changed } = setup(() => open);
  onTestFinished(queue.dispose);
  api.listPullRequests.mockResolvedValueOnce({
    items: [pr(3), open, pr(1)],
    more: false,
  });
  await queue.refresh();
  api.listPullRequests.mockImplementation(async (_, page) =>
    page === 1
      ? { items: [pr(3)], more: true }
      : { items: [pr(1)], more: false },
  );
  api.getOpenPull
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(open);
  await queue.refresh();
  expect(queue.error.value?.message).toBe("Offline");
  expect(queue.items.value).toContainEqual(open);
  await queue.refresh();
  expect(queue.items.value).toContainEqual(open);
  expect(queue.notice.value?.text).toBe("0 new, 0 updated, 0 closed.");
  expect(changed).not.toHaveBeenCalled();
});

it("refreshes comment indicators on every row without reopening PRs or restarting reviews", async () => {
  const { api, queue, changed } = setup();
  onTestFinished(queue.dispose);
  const open = pr(1);
  api.listPullRequests.mockResolvedValueOnce({
    items: [open, { ...pr(2), hasComments: true }],
    more: false,
  });
  await queue.refresh();
  queue.applyFeedback(open, { approvedByMe: false, hasComments: false });
  api.listPullRequests.mockResolvedValueOnce({
    items: [
      { ...open, approvedByMe: true, hasComments: true },
      { ...pr(2), hasComments: null },
    ],
    more: false,
  });
  await queue.refresh();
  expect(api.getOpenPull).not.toHaveBeenCalled();
  expect(queue.items.value.map((pr) => pr.hasComments)).toEqual([true, null]);
  expect(changed).not.toHaveBeenCalled();
});

it("checks just one PR and distinguishes a rename, unchanged head and closure", async () => {
  const { api, queue, changed } = setup();
  const renamed = { ...pr(2), title: "New title" };
  api.listPullRequests.mockResolvedValue({
    items: [pr(2), pr(1)],
    more: false,
  });
  api.getOpenPull
    .mockResolvedValueOnce(renamed)
    .mockResolvedValueOnce(renamed)
    .mockResolvedValueOnce(null);
  await queue.refresh();
  await queue.refresh(2);
  expect(api.getOpenPull).toHaveBeenCalledWith("repo", 2, "model", "medium");
  expect(queue.badges.value.get(2)).toBe("Updated");
  await queue.refresh(2);
  expect(queue.notice.value).toEqual({ number: 2, text: "No changes." });
  expect(changed).toHaveBeenCalledTimes(1);
  await queue.refresh(2);
  expect(queue.items.value).toEqual([pr(1)]);
  expect(queue.notice.value).toEqual({ number: 2, text: "Closed." });
  expect(changed).toHaveBeenLastCalledWith(2);
  expect(api.listPullRequests).toHaveBeenCalledOnce();
});

it("updates draft and conflict badges on refresh without invalidating the same review", async () => {
  const { api, queue, changed } = setup();
  const original = { ...pr(3), draft: true as const, hasConflicts: true };
  api.listPullRequests.mockResolvedValue({ items: [original], more: false });
  await queue.refresh();
  api.getOpenPull.mockResolvedValueOnce(pr(3));
  await queue.refresh(3);
  expect(queue.items.value).toEqual([pr(3)]);
  expect(queue.badges.value.get(3)).toBe("Updated");
  expect(changed).not.toHaveBeenCalled();
  queue.dispose();
});

it("updates counts when only the target advances and clears stale counts when comparison fails", async () => {
  const { api, queue } = setup();
  const initial = { ...pr(3), comparison: { ahead: 2, behind: 0 } };
  const advanced = { ...initial, comparison: { ahead: 2, behind: 1 } };
  const unavailable = {
    ...initial,
    comparison: { unavailable: "Branch deleted." },
  };
  api.listPullRequests
    .mockResolvedValueOnce({ items: [initial], more: false })
    .mockResolvedValueOnce({ items: [unavailable], more: false });
  api.getOpenPull.mockResolvedValueOnce(advanced);
  await queue.refresh();
  expect(queue.items.value[0]).toEqual(initial);
  await queue.refresh(3);
  expect(queue.badges.value.get(3)).toBe("Updated");
  expect(queue.items.value[0]).toEqual(advanced);
  await queue.refresh();
  expect(queue.items.value[0]).toEqual(unavailable);
});

it("retains the last complete result on failure and drops a late response after switching repositories", async () => {
  const { api, queue, changed } = setup();
  api.listPullRequests
    .mockResolvedValueOnce({ items: [pr(1)], more: false })
    .mockResolvedValueOnce({ items: [pr(2)], more: true })
    .mockRejectedValueOnce(new Error("Offline"));
  await queue.refresh();
  await queue.refresh();
  expect(queue.error.value).toMatchObject({
    message: "Offline",
    reconnect: false,
  });

  expect(queue.items.value).toEqual([pr(1)]);
  let finish!: (value: PullSummary) => void;
  api.getOpenPull.mockImplementation(
    () =>
      new Promise((r) => {
        finish = r;
      }),
  );
  const pending = queue.refresh(1);
  await queue.refresh(1);
  expect(api.getOpenPull).toHaveBeenCalledOnce();
  queue.dispose();
  finish(pr(1, "other"));
  await pending;
  expect(changed).not.toHaveBeenCalled();
});

it("offers reconnection only for access errors and retains the failed refresh target", async () => {
  const { api, queue } = setup();
  api.getOpenPull
    .mockRejectedValueOnce(new Error("Timed out"))
    .mockResolvedValueOnce(pr(7));
  await queue.refresh(7);
  expect(queue.error.value).toEqual({
    message: "Timed out",
    number: 7,
    reconnect: false,
  });
  await queue.refresh(queue.error.value?.number);
  expect(queue.error.value).toBeUndefined();
  expect(api.listPullRequests).not.toHaveBeenCalled();
  api.listPullRequests.mockRejectedValueOnce(
    new RepositoryAccessError("Grant expired"),
  );
  await queue.refresh();
  expect(queue.error.value).toMatchObject({
    message: "Grant expired",
    reconnect: true,
  });
});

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
