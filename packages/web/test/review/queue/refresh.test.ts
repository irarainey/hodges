import {
  type PullSummary,
  queueItem,
  RepositoryAccessError,
} from "@workspace/core/repositories";
import { expect, it, onTestFinished, vi } from "vitest";
import { pr, repository, setup } from "./fixture";

it("offers creation only after a complete list and includes filtered-out drafts but not forks", async () => {
  const { api, queue } = setup();
  onTestFinished(queue.dispose);
  expect(queue.canCreatePull("topic")).toBe(false);
  api.listPullRequests
    .mockResolvedValueOnce({
      items: [{ ...pr(1), fromFork: true }],
      more: true,
    })
    .mockResolvedValueOnce({ items: [{ ...pr(2), draft: true }], more: false });
  await queue.refresh();
  await queue.setTags([{ field: "state", value: "Not draft" }]);
  expect(queue.filteredItems.value.map((item) => item.number)).toEqual([1]);
  expect(queue.canCreatePull("topic")).toBe(false);
  expect(queue.canCreatePull("Topic")).toBe(true);
  api.getOpenPull.mockResolvedValueOnce(null);
  await queue.refresh(2);
  expect(queue.canCreatePull("topic")).toBe(true);
  api.listPullRequests.mockRejectedValueOnce(new Error("List unavailable"));
  await queue.refresh();
  expect(queue.canCreatePull("topic")).toBe(false);
});

it("distinguishes fork sources from same-named branches on all three hosts", async () => {
  const common = { title: "Change" };
  const github = await queueItem(
    {
      ...common,
      number: 1,
      head: { ref: "topic", repo: { id: 1 } },
      base: { ref: "main", repo: { id: 2 } },
    },
    true,
  );
  const gitlab = await queueItem(
    {
      ...common,
      iid: 2,
      source_branch: "topic",
      target_branch: "main",
      source_project_id: 1,
      target_project_id: 2,
    },
    false,
    undefined,
    true,
  );
  const azure = await queueItem(
    {
      ...common,
      pullRequestId: 3,
      sourceRefName: "refs/heads/topic",
      targetRefName: "refs/heads/main",
      forkSource: { repository: { id: "other" } },
    },
    false,
  );
  for (const item of [github, gitlab, azure])
    expect(item).toMatchObject({ source: "topic", fromFork: true });
});

it("replaces the last PR preview before a slow branch scan finishes", async () => {
  let release!: () => void;
  const { api, queue } = setup(
    undefined,
    repository,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  onTestFinished(queue.dispose);
  api.listPullRequests.mockImplementation(
    async (_, __, ___, ____, _____, preview) => {
      preview?.({ items: [pr(1)], more: false });
      return { items: [pr(1)], more: false };
    },
  );
  const refresh = queue.refresh();
  try {
    await vi.waitFor(() => expect(queue.isPreview(1)).toBe(false));
    expect(queue.busy.value).toBe("all");
    expect(queue.items.value.map((row) => row.number)).toEqual([1]);
  } finally {
    release();
    await refresh;
  }
});

it("reports a newly opened GitLab merge request in its project's queue", async () => {
  const { api, queue } = setup(
    undefined,
    "https://gitlab.com/group/subgroup/repo",
  );
  onTestFinished(queue.dispose);
  api.listPullRequests.mockResolvedValueOnce({ items: [], more: false });
  api.getOpenPull.mockResolvedValueOnce(pr(12));
  await queue.refresh();
  await queue.refresh(12);
  expect(queue.badges.value.get(12)).toBe("New MR");
  expect(queue.notice.value?.text).toBe("New MR.");
});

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
  expect(api.getOpenPull).toHaveBeenCalledWith(
    repository,
    2,
    "model",
    "medium",
  );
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

it("does not match provisional approval filters or keep a failed preview as a complete list", async () => {
  const { api, queue } = setup();
  onTestFinished(queue.dispose);
  await queue.setTags([{ field: "approval", value: "Unapproved" }]);
  api.listPullRequests.mockImplementationOnce(async (...args) => {
    args[5]?.({ items: [pr(3)], more: false });
    expect(queue.items.value).toEqual([pr(3)]);
    expect(queue.filteredItems.value).toEqual([]);
    throw new RepositoryAccessError("Grant expired");
  });
  await queue.refresh();
  expect(queue.items.value).toEqual([]);
  expect(queue.error.value).toMatchObject({ reconnect: true });
  api.listPullRequests.mockResolvedValueOnce({ items: [pr(3)], more: false });
  await queue.refresh();
  expect(queue.filteredItems.value).toEqual([pr(3)]);
});
