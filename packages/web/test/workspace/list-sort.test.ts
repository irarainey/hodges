import type { PullSummary } from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import { assert, expect, it, onTestFinished, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import { launch, pr, repo, report } from "./fixture";

async function openWorkspace() {
  const app = launch();
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const saved = workspacePreferences(db.scope("profile"));
  saved.update({
    changes: { repository: { action: "add", url: repo }, autoSummarise: false },
  });
  vi.spyOn(app.api, "getPreferences").mockImplementation(async () =>
    saved.read(),
  );
  vi.spyOn(app.api, "updatePreferences").mockImplementation(async (update) =>
    saved.update(update),
  );
  await useWorkspaceProfile().load();
  return app;
}

it("orders open PRs across loaded pages in both directions, keeping ties stable and missing values last", async () => {
  const { controller, api } = await openWorkspace();
  const queue = controller.pullQueue.value;
  assert.isDefined(queue);
  const items: PullSummary[] = [
    {
      ...pr,
      number: 41,
      author: "private-Zoe",
      openedAt: 200,
      reviewLevel: "ok",
      approvalCount: 0,
    },
    {
      ...pr,
      number: 42,
      author: "private-amy",
      openedAt: 100,
      updatedAt: 720,
      headCommittedAt: 300,
      reviewLevel: "dangerous",
      minimumApprovals: 3,
    },
    {
      ...pr,
      number: 43,
      author: "private-Ben",
      openedAt: 200,
      headCommittedAt: 560,
      reviewLevel: "medium",
      approvedByMe: true,
    },
    {
      ...pr,
      number: 44,
      author: "private-ben",
      updatedAt: 720,
      reviewLevel: "unrated",
    },
  ];
  vi.mocked(api.listPullRequests)
    .mockResolvedValueOnce({ items: items.slice(0, 2), more: true })
    .mockResolvedValueOnce({ items: items.slice(2), more: false });
  await queue.refresh();
  const sort = controller.listSort;
  const ids = () => sort.rows.value.map((row) => row.pr.number);
  expect(sort.selection.value).toEqual({
    field: "age",
    direction: "ascending",
  });
  expect(ids()).toEqual([41, 43, 42, 44]);
  for (const [field, ascending, descending] of [
    ["age", [41, 43, 42, 44], [42, 41, 43, 44]],
    ["updated", [42, 44, 43, 41], [43, 42, 44, 41]],
    ["risk", [41, 43, 42, 44], [42, 43, 41, 44]],
    ["author", [42, 43, 44, 41], [41, 43, 44, 42]],
    ["approvals", [41, 43, 42, 44], [42, 43, 41, 44]],
  ] as const) {
    await sort.setSort({ field, direction: "ascending" });
    expect(ids()).toEqual(ascending);
    await sort.setSort({ field, direction: "descending" });
    expect(ids()).toEqual(descending);
  }
  const logs = captureActivity(webActivity);
  await sort.setSort({ field: "author", direction: "descending" });
  expect(ids()).toEqual([41, 43, 44, 42]);
  expect(logs.map(({ action, outcome }) => [action, outcome])).toEqual([
    ["sortPullList", "started"],
    ["sortPullList", "completed"],
  ]);
  expect(JSON.stringify(logs)).not.toContain("private-");
  expect(queue.items.value).toEqual(items);
});

it("sorts by the displayed live risk without closing the open PR or requesting another review", async () => {
  const { controller, api, summarise } = await openWorkspace();
  const queue = controller.pullQueue.value;
  assert.isDefined(queue);
  const other = { ...pr, number: 8, reviewLevel: "medium" as const };
  vi.mocked(api.listPullRequests).mockResolvedValueOnce({
    items: [{ ...pr, reviewLevel: "dangerous" }, other],
    more: false,
  });
  await queue.refresh();
  await controller.open(pr); // The details have no review yet, unlike the last list refresh.
  const sort = controller.listSort;
  await sort.setSort({ field: "risk", direction: "descending" });
  const ids = () => sort.rows.value.map((row) => row.pr.number);
  expect(ids()).toEqual([other.number, pr.number]);
  controller.pullReviews.value?.update(pr.number, {
    report: { ...report, level: "risky" },
  });
  expect(ids()).toEqual([pr.number, other.number]);
  expect(controller.selected.value?.number).toBe(pr.number);
  expect(summarise).not.toHaveBeenCalled();
});

it("keeps the saved order and reports a failed sort change", async () => {
  const { controller, api } = await openWorkspace();
  const sort = controller.listSort;
  await sort.setSort({ field: "approvals", direction: "ascending" });
  vi.mocked(api.updatePreferences).mockRejectedValueOnce(
    new Error("Could not save sort order."),
  );
  await sort.setSort({ field: "author", direction: "descending" });
  expect(sort.error.value).toBe("Could not save sort order.");
  expect(sort.selection.value).toEqual({
    field: "approvals",
    direction: "ascending",
  });
  expect(sort.saving.value).toBe(false);
});
