import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { webActivity } from "../../src/api/activity";
import { useSidebarLists } from "../../src/workspace/sidebar-lists";

afterEach(() => vi.unstubAllGlobals());

function reopen() {
  const lists = useSidebarLists(createPinia());
  lists.restore();
  return lists;
}

it("remembers each list independently without overwriting the two-list split", () => {
  const storage = new Map([["hodges.branchHeightPercent", "58"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const lists = reopen();
  expect(lists.visible).toEqual({ branches: true, requests: true });
  lists.toggle("requests");
  expect(reopen().visible).toEqual({ branches: true, requests: false });
  lists.toggle("branches");
  expect(reopen().visible).toEqual({ branches: false, requests: false });
  lists.toggle("requests");
  expect(reopen().visible).toEqual({ branches: false, requests: true });
  lists.toggle("branches");
  expect(reopen().visible).toEqual({ branches: true, requests: true });
  expect(storage.get("hodges.branchHeightPercent")).toBe("58");
});

it("keeps both lists for invalid storage and allows session-only changes when saving fails", () => {
  const records = captureActivity(webActivity);
  vi.stubGlobal("localStorage", {
    getItem: () =>
      JSON.stringify({ branches: "private-name", requests: false }),
    setItem: () => {
      throw new Error("private-path");
    },
  });
  const lists = reopen();
  expect(lists.visible).toEqual({ branches: true, requests: true });
  expect(lists.notice).toContain("invalid");
  lists.toggle("branches");
  expect(lists.visible).toEqual({ branches: false, requests: true });
  expect(lists.notice).toContain("could not be saved");
  expect(records.at(-1)).toMatchObject({
    action: "saveSidebarLists",
    outcome: "failed",
  });
  expect(JSON.stringify([lists.notice, records])).not.toContain("private-");
});
