import { createPinia, setActivePinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { queueWidth, useWorkspace } from "../src/stores/workspace";

afterEach(() => vi.unstubAllGlobals());

it("restores an existing splitter layout until a resize saves its replacement immediately", () => {
  const storage = new Map([
    [
      "reka:hodges.review-workspace",
      JSON.stringify({
        "review-detail,review-queue": { layout: [34, 66], expandToSizes: {} },
      }),
    ],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  setActivePinia(createPinia());
  const workspace = useWorkspace();
  expect(workspace.readQueueWidth()).toBe(34);
  workspace.saveQueueWidth(39.5);
  setActivePinia(createPinia());
  expect(useWorkspace().readQueueWidth()).toBe(39.5);
});

it("uses the default split and reports an unusable saved position", () => {
  vi.stubGlobal("localStorage", { getItem: () => "100" });
  setActivePinia(createPinia());
  const workspace = useWorkspace();
  expect(workspace.readQueueWidth()).toBe(queueWidth.initial);
  expect(workspace.layoutNotice).toContain("invalid");
});

it("keeps the list intact on a failed removal, then restores only the remaining repository", () => {
  const github = "https://github.com/acme/repo";
  const azure = "https://dev.azure.com/acme/project/_git/repo";
  let saved = JSON.stringify([github, azure]);
  const setItem = vi.fn((_key: string, value: string) => {
    saved = value;
  });
  vi.stubGlobal("localStorage", { getItem: () => saved, setItem });
  setActivePinia(createPinia());
  const workspace = useWorkspace();
  setItem.mockImplementationOnce(() => {
    throw new Error("Storage unavailable");
  });
  expect(() => workspace.forget(github)).toThrow("Cannot save");
  expect(workspace.repositories).toEqual([github, azure]);
  workspace.forget(github);
  setActivePinia(createPinia());
  expect(useWorkspace().repositories).toEqual([azure]);
});
