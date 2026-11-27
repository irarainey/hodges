import { defaultPreferences } from "@workspace/core/workspace-preferences";
import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "vue";
import { HttpApiClient } from "../src/api/http";
import { apiKey } from "../src/api/injection";
import { queueWidth, useWorkspace } from "../src/stores/workspace";
import { useWorkspaceProfile } from "../src/stores/workspace-profile";

function launch(api = new HttpApiClient()) {
  const pinia = createPinia();
  createApp({}).provide(apiKey, api).use(pinia);
  return useWorkspace(pinia);
}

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
  const workspace = launch();
  expect(workspace.readQueueWidth()).toBe(34);
  workspace.saveQueueWidth(39.5);
  expect(launch().readQueueWidth()).toBe(39.5);
});

it("uses the default split and reports an unusable saved position", () => {
  vi.stubGlobal("localStorage", { getItem: () => "100" });
  const workspace = launch();
  expect(workspace.readQueueWidth()).toBe(queueWidth.initial);
  expect(workspace.layoutNotice).toContain("invalid");
});

it("keeps the database list intact on a failed removal and displays the committed result on retry", async () => {
  const github = "https://github.com/acme/repo";
  const azure = "https://dev.azure.com/acme/project/_git/repo";
  vi.stubGlobal("localStorage", { removeItem: vi.fn() });
  const api = new HttpApiClient();
  vi.spyOn(api, "getPreferences").mockResolvedValue({
    ...defaultPreferences(),
    repositories: [github, azure],
  });
  const write = vi
    .spyOn(api, "updatePreferences")
    .mockRejectedValueOnce(new Error("Cannot save"))
    .mockResolvedValue({ ...defaultPreferences(), repositories: [azure] });
  const workspace = launch(api);
  await useWorkspaceProfile().load();
  await expect(workspace.forget(github)).rejects.toThrow("Cannot save");
  expect(workspace.repositories).toEqual([github, azure]);
  await workspace.forget(github);
  expect(write).toHaveBeenLastCalledWith({
    changes: { repository: { action: "remove", url: github } },
  });
  expect(workspace.repositories).toEqual([azure]);
});
