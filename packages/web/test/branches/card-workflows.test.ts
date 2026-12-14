import type { BranchComparison, BranchReview } from "@workspace/core/contracts";
import { RepositoryRateLimitError } from "@workspace/core/repositories";
import { expect, it, vi } from "vitest";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { deferred, launch, pr, repo, report } from "../workspace/fixture";

const head = "a".repeat(40);
const base = "b".repeat(40);
function snapshot(branch: string): BranchComparison {
  return {
    branch,
    head,
    base,
    defaultBranch: "main",
    mergeBase: base,
    revision: "c".repeat(64),
    files: {
      items: [{ path: "file.ts", status: "added", partial: false }],
      truncated: false,
    },
    commits: { items: [], truncated: false },
    cached: { files: [], overview: report },
  };
}

it.each([false, true])(
  "runs a branch card review without navigating (selected PR: %s)",
  async (selected) => {
    const { controller, api, prefs } = launch();
    prefs.autoSummarise = false;
    vi.spyOn(api, "getBranchHead").mockResolvedValue({
      head,
      mayRestore: false,
    });
    const compare = deferred<BranchComparison>();
    vi.spyOn(api, "getBranchComparison").mockReturnValue(compare.promise);
    const finished = deferred<BranchReview>();
    const run = vi.spyOn(api, "reviewBranch").mockReturnValue(finished.promise);
    useWorkspaceProfile().settings.selectedBranches = { [repo]: ["topic"] };
    if (selected) await controller.open(pr);
    const { branches } = controller;
    const started = branches.reviewCard("topic");
    expect(branches.card("topic").loadingDetails).toBe(true);
    expect(branches.selected.value).toBeUndefined();
    compare.resolve(snapshot("topic"));
    await started;
    expect(run).toHaveBeenCalledOnce();
    expect(branches.card("topic").reviewing).toBe(true);
    finished.resolve({
      revision: snapshot("topic").revision,
      files: [],
      overview: report,
    });
    await vi.waitFor(() =>
      expect(branches.card("topic").reviewing).toBe(false),
    );
    expect(branches.comparison.value).toBeUndefined();
    expect(controller.selected.value?.number).toBe(
      selected ? pr.number : undefined,
    );
  },
);

it("restores only previously loaded cards on startup and checks a shared moving target once per refresh", async () => {
  const { api, mountRepository } = launch();
  const followed = ["one", "two", "unopened"];
  const tip = vi
    .spyOn(api, "getBranchHead")
    .mockImplementation(async (_, name) => ({
      head,
      mayRestore: name !== "unopened",
    }));
  const compare = vi
    .spyOn(api, "getBranchComparison")
    .mockImplementation(async (_, name) => snapshot(name));
  const target = vi
    .spyOn(api, "getBranchTarget")
    .mockResolvedValue({ name: "main", head: base });
  const run = vi.spyOn(api, "reviewBranch");
  useWorkspaceProfile().settings.selectedBranches = { [repo]: followed };
  const fresh = mountRepository(repo);
  await vi.waitFor(() => {
    expect(fresh.branches.card("two").level).toBe(report.level);
    expect(fresh.pullQueue.value?.busy.value).toBeUndefined();
  });
  expect(fresh.branches.card("one")).toMatchObject({
    files: "1 file",
    commits: "0 commits",
    level: report.level,
  });
  expect(fresh.branches.card("unopened").files).toBeUndefined();
  expect(fresh.branches.selected.value).toBeUndefined();
  await fresh.branches.open("one");
  compare.mockClear();
  tip.mockClear();
  target.mockResolvedValue({ name: "main", head });
  compare.mockImplementation(async (_, branch) => ({
    ...snapshot(branch),
    base: head,
    mergeBase: head,
    revision: "d".repeat(64),
    cached: undefined,
    files: { items: [], truncated: false },
  }));
  await fresh.pullQueue.value?.refresh();
  expect(target).toHaveBeenCalledOnce();
  expect(tip.mock.calls.map(([, name]) => name)).toEqual(followed);
  expect(compare.mock.calls.map(([, name]) => name)).toEqual(["one", "two"]);
  expect(fresh.branches.comparison.value?.base).toBe(head);
  for (const name of ["one", "two"])
    expect(fresh.branches.card(name)).toMatchObject({
      files: "0 files",
      level: undefined,
    });
  expect(run).not.toHaveBeenCalled();
});

it("stops a throttled branch scan and waits before refreshing branches or PRs", async () => {
  const { controller, api } = launch();
  const clock = vi.spyOn(Date, "now");
  const start = Date.now();
  clock.mockReturnValue(start);
  const tip = vi
    .spyOn(api, "getBranchHead")
    .mockRejectedValueOnce(
      new RepositoryRateLimitError("Wait 60 seconds.", 60_000),
    )
    .mockResolvedValue({ head, mayRestore: false });
  useWorkspaceProfile().settings.selectedBranches = {
    [repo]: ["one", "two", "three"],
  };
  try {
    await vi.waitFor(() =>
      expect(controller.branches.card("one").status).toBe("Refresh failed"),
    );
    expect(tip).toHaveBeenCalledTimes(1);
    const list = vi.mocked(api.listPullRequests);
    list.mockClear();
    clock.mockReturnValue(start + 59_999);
    await controller.pullQueue.value?.refresh();
    expect(list).not.toHaveBeenCalled();
    expect(tip).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(start + 60_000);
    await controller.pullQueue.value?.refresh();
    expect(tip.mock.calls.map(([, name]) => name)).toEqual([
      "one",
      "one",
      "two",
      "three",
    ]);
  } finally {
    clock.mockRestore();
  }
});
