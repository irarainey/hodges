import type { PullPage } from "@workspace/core/repositories";
import { assert, expect, it, vi } from "vitest";
import { deferred, launch, pr } from "./fixture";

it("opens a listed PR before enrichment and keeps its pane when counts and sort order arrive", async () => {
  const pending = deferred<PullPage>();
  const other = { ...pr, number: 8 };
  const { controller, prefs, getDetails, api } = launch(async (...args) => {
    args[5]?.({ items: [other, pr], more: false });
    return pending.promise;
  });
  prefs.autoSummarise = false;
  const queue = controller.pullQueue.value;
  assert.isDefined(queue);
  const listed = controller.listSort.rows.value[0].pr;
  expect(listed.number).toBe(8);
  expect(queue.isPreview(8)).toBe(true);
  await controller.open(listed);
  expect(getDetails.mock.calls[0][1]).toBe(8);
  expect(controller.details.value?.revision).toBe("a");
  expect(queue.busy.value).toBe("all");
  const details = controller.details.value;
  pending.resolve({
    items: [
      { ...other, openedAt: 1, commentCount: 3 },
      { ...pr, openedAt: 2 },
    ],
    more: false,
  });
  await vi.waitFor(() => expect(queue.busy.value).toBeUndefined());
  expect(controller.listSort.rows.value.map(({ pr }) => pr.number)).toEqual([
    7, 8,
  ]);
  expect(controller.selected.value?.number).toBe(8);
  expect(controller.details.value).toBe(details);
  expect(getDetails).toHaveBeenCalledOnce();
  expect(queue.isPreview(8)).toBe(false);
  expect(queue.badges.value.size).toBe(0);
  expect(api.listPullRequests).toHaveBeenCalledOnce();
});
