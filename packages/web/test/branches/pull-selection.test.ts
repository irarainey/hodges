import type {
  BranchComparison,
  PullReviewResult,
} from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { data, deferred, launch, pr, repo, report } from "../workspace/fixture";

const branch: BranchComparison = {
  branch: "topic",
  defaultBranch: "main",
  head: "a".repeat(40),
  base: "b".repeat(40),
  mergeBase: "c".repeat(40),
  revision: "a".repeat(64),
  files: { items: [], truncated: false },
  commits: { items: [], truncated: false },
};

function setup() {
  const app = launch();
  vi.spyOn(app.api, "getBranchComparison").mockResolvedValue(branch);
  vi.spyOn(app.api, "getBranchHead").mockResolvedValue({
    head: branch.head,
    mayRestore: false,
  });
  useWorkspaceProfile().settings.selectedBranches = { [repo]: [branch.branch] };
  return app;
}

it.each([true, false])(
  "defers a hidden PR push and checks the current new-head switch on return (%s)",
  async (enabled) => {
    const { controller, prefs, getDetails, summarise } = setup();
    getDetails
      .mockResolvedValueOnce({
        ...data("a"),
        headCommit: "a",
        cached: { files: [], pull: report },
      })
      .mockResolvedValue({ ...data("b"), headCommit: "b" });
    await controller.open(pr);
    await controller.branches.open(branch.branch);
    await controller.pullQueue.value?.refresh(pr.number);
    expect(controller.pullQueue.value?.badges.value.get(pr.number)).toBe(
      "New commits",
    );
    expect(summarise).not.toHaveBeenCalled();
    expect(getDetails).toHaveBeenCalledOnce();
    prefs.autoReviewNewHead = enabled;
    await controller.open(pr);
    await vi.waitFor(() =>
      expect(controller.details.value?.revision).toBe("b"),
    );
    expect(summarise).toHaveBeenCalledTimes(enabled ? 1 : 0);
    if (enabled)
      expect(summarise.mock.calls[0][6]?.snapshot).toBe("snapshot-b");
  },
);

it("starts an enabled PR review on return, but does not stop or duplicate it on further pane switches", async () => {
  const { controller, prefs, getDetails, summarise } = setup();
  const pending = deferred<PullReviewResult>();
  summarise.mockReturnValue(pending.promise);
  prefs.autoSummarise = false;
  await controller.open(pr);
  await controller.branches.open(branch.branch);
  prefs.autoSummarise = true;
  await nextTick();
  expect(summarise).not.toHaveBeenCalled();
  await controller.open(pr);
  await vi.waitFor(() => expect(summarise).toHaveBeenCalledOnce());
  await controller.branches.open(branch.branch);
  expect(summarise.mock.calls[0][2].aborted).toBe(false);
  pending.resolve({ ...report, revision: "a" });
  await vi.waitFor(() =>
    expect(controller.pullReviews.value?.states.get(pr.number)?.report).toEqual(
      report,
    ),
  );
  await controller.open(pr);
  expect(summarise).toHaveBeenCalledOnce();
  expect(getDetails).toHaveBeenCalledOnce();
});
