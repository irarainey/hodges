import type { ApiClient } from "@workspace/core/contracts";
import { SqliteStore } from "@workspace/core/sqlite-store";
import {
  defaultPreferences,
  workspacePreferences,
} from "@workspace/core/workspace-preferences";
import { createPinia, disposePinia } from "pinia";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createApp, effectScope } from "vue";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { useSession } from "../../src/account/session";
import { loggedWebClient, webActivity } from "../../src/api/activity";
import { HttpApiClient } from "../../src/api/http";
import { apiKey } from "../../src/api/injection";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";
import {
  branchHeight,
  queueWidth,
  useDividerPosition,
} from "../../src/workspace/divider-position";
import { usePullWorkspace } from "../../src/workspace/pull-workspace";
import { useWorkspace } from "../../src/workspace/workspace";

function launch(api: ApiClient = new HttpApiClient()) {
  const pinia = createPinia();
  createApp({}).provide(apiKey, api).use(pinia);
  return useWorkspace(pinia);
}

afterEach(() => vi.unstubAllGlobals());

it("persists moves in both directions and filters the picker without changing selection or granting access", async () => {
  const [first, offline, last] = ["first", "offline", "last"].map(
    (name) => `https://github.com/private-owner/${name}`,
  );
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const saved = workspacePreferences(db.scope("profile"));
  saved.update({
    import: {
      ...defaultPreferences(),
      repositories: [first, offline, last],
      selectedRepository: first,
    },
  });
  vi.stubGlobal("localStorage", { removeItem: vi.fn() });
  const api = new HttpApiClient();
  vi.spyOn(api, "getPreferences").mockImplementation(async () => saved.read());
  vi.spyOn(api, "updatePreferences").mockImplementation(async (update) =>
    saved.update(update),
  );
  const records = captureActivity(webActivity);
  async function reopen() {
    const workspace = launch(loggedWebClient(api));
    await useWorkspaceProfile().load();
    useSession().status = {
      mode: "github",
      connectedRepositories: [first, last],
    };
    return workspace;
  }
  const workspace = await reopen();
  await workspace.moveRepository(last, first);
  expect(workspace.repositories).toEqual([last, first, offline]);
  await workspace.moveRepository(first, offline);
  const reopened = await reopen();
  expect(reopened.repositories).toEqual([last, offline, first]);
  expect(reopened.connectedRepositories).toEqual([last, first]);
  expect(reopened.selectedRepository).toBe(first);
  const absent = "https://github.com/private-owner/absent";
  await expect(reopened.moveRepository(absent, first)).rejects.toThrow(
    "no longer in the workspace",
  );
  await expect(reopened.moveRepository(first, absent)).rejects.toThrow(
    "no longer in the workspace",
  );
  expect(saved.read()?.repositories).toEqual([last, offline, first]);
  expect(
    records
      .filter(
        (r) => r.action === "updatePreferences" && r.outcome !== "started",
      )
      .map((r) => r.outcome),
  ).toEqual(["completed", "completed", "failed", "failed"]);
  expect(JSON.stringify(records)).not.toContain("private-owner");
});

it("keeps saved addresses on sign-out but opens them only after the new account's access check succeeds", async () => {
  const github = "https://github.com/acme/first";
  const azure = "https://dev.azure.com/acme/project/_git/second";
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const saved = workspacePreferences(db.scope("profile"));
  for (const url of [github, azure])
    saved.update({ changes: { repository: { action: "add", url } } });
  const api = new HttpApiClient();
  vi.stubGlobal("localStorage", { removeItem: vi.fn() });
  vi.spyOn(api, "getPreferences").mockResolvedValue(saved.read());
  vi.spyOn(api, "updatePreferences").mockImplementation(async (update) =>
    saved.update(update),
  );
  vi.spyOn(api, "signOut").mockResolvedValue();
  vi.spyOn(api, "signIn").mockResolvedValue();
  vi.spyOn(api, "status").mockResolvedValue({ mode: "github" });
  const connect = vi
    .spyOn(api, "connectRepository")
    .mockImplementation(async (input) => input.url);
  const workspace = launch(api);
  const session = useSession();
  await useWorkspaceProfile().load();
  session.status = { mode: "github", connectedRepositories: [github, azure] };
  expect(workspace.selectedRepository).toBe(azure);
  expect(await session.signOut()).toBe(true);
  expect(await session.signIn({ mode: "github", token: "new-sign-in" })).toBe(
    true,
  );
  expect(workspace.repositories).toEqual([azure, github]);
  expect(workspace.selectedRepository).toBeUndefined();
  connect.mockRejectedValueOnce(new Error("Access denied"));
  await expect(
    workspace.connectRepository({ url: azure, auth: "token", token: "wrong" }),
  ).rejects.toThrow("Access denied");
  expect(workspace.connectedRepositories).toEqual([]);
  await workspace.connectRepository({ url: github, auth: "github" });
  expect(workspace.connectedRepositories).toEqual([github]);
  expect(workspace.selectedRepository).toBe(github);
  await workspace.connectRepository({
    url: azure,
    auth: "token",
    token: "private-pat",
  });
  expect(workspace.selectedRepository).toBe(azure);
  expect(workspace.repositories).toEqual([azure, github]);
  await workspace.connectRepository({
    url: github,
    auth: "token",
    token: "replacement-pat",
  });
  expect(workspace.connectedRepositories).toEqual([azure, github]);
  expect(workspace.selectedRepository).toBe(azure);
  expect(JSON.stringify([saved.read(), session.status])).not.toContain(
    "private-pat",
  );
});

it("reopens the last picked repository's queue and falls back when that repository is removed", async () => {
  const first = "https://github.com/acme/first";
  const second = "https://dev.azure.com/acme/project/_git/second";
  vi.stubGlobal("localStorage", { removeItem: vi.fn() });
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("workspace-test");
  const saved = workspacePreferences(scope);
  const { selectedRepository: _oldProfileHadNoSelection, ...legacy } =
    defaultPreferences();
  scope.set("workspace", "preferences", "v1", {
    ...legacy,
    repositories: [first, second],
  });
  const api = new HttpApiClient();
  vi.spyOn(api, "getPreferences").mockImplementation(async () => saved.read());
  vi.spyOn(api, "updatePreferences").mockImplementation(async (input) =>
    saved.update(input),
  );
  const queue = vi
    .spyOn(api, "listPullRequests")
    .mockResolvedValue({ items: [], more: false });
  async function start() {
    const pinia = createPinia();
    const app = createApp({}).provide(apiKey, api).use(pinia);
    await useWorkspaceProfile(pinia).load();
    useSession(pinia).status = {
      mode: "github",
      connectedRepositories: [first, second],
    };
    const view = effectScope();
    view.run(() =>
      app.runWithContext(() => {
        for (const url of useWorkspace(pinia).repositories)
          usePullWorkspace(url);
      }),
    );
    onTestFinished(() => {
      view.stop();
      disposePinia(pinia);
    });
    return useWorkspace(pinia);
  }
  const workspace = await start();
  expect(queue.mock.lastCall?.[0]).toBe(first);
  await workspace.selectRepository(second);
  expect(queue.mock.lastCall?.[0]).toBe(second);
  expect(workspace.repositories).toEqual([first, second]);
  queue.mockClear();
  const reopened = await start();
  expect(queue.mock.calls.map(([url]) => url)).toEqual([second]);
  await reopened.forget(second);
  expect(queue.mock.lastCall?.[0]).toBe(first);
  expect(saved.read()?.selectedRepository).toBe(first);
  await reopened.selectRepository(second);
  expect(reopened.repositoryNotice).toContain("no longer in the workspace");
  await reopened.forget(first);
  expect(saved.read()?.selectedRepository).toBeNull();
});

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
  const records = captureActivity(webActivity);
  vi.stubGlobal("localStorage", {
    getItem: () => "private-value",
    setItem: () => {
      throw new Error("private-storage-path");
    },
  });

  const workspace = launch();
  expect(workspace.readQueueWidth()).toBe(queueWidth.initial);
  expect(workspace.layoutNotice).toContain("invalid");
  workspace.saveQueueWidth(30);
  workspace.saveQueueWidth(31);
  expect(
    records.filter((r) => r.outcome === "failed").map((r) => r.action),
  ).toEqual(["restoreDivider", "saveDivider"]);
  expect(JSON.stringify(records)).not.toContain("private-");
});

it("restores the branch split separately from the sidebar width and rejects positions that hide a list", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  launch().saveQueueWidth(32);
  const split = () => useDividerPosition("branchHeightPercent");
  expect(split().read()).toBe(branchHeight.initial);
  split().save(62.5);
  expect(split().read()).toBe(62.5);
  expect(launch().readQueueWidth()).toBe(32);
  const records = captureActivity(webActivity);
  for (const invalid of ["0", "100", "private-invalid-layout"]) {
    storage.set("hodges.branchHeightPercent", invalid);
    const reopened = split();
    expect(reopened.read()).toBe(branchHeight.initial);
    expect(reopened.notice.value).toContain("invalid");
  }
  expect(
    records.filter((r) => r.outcome === "failed").map((r) => r.action),
  ).toEqual(["restoreDivider", "restoreDivider", "restoreDivider"]);
  expect(JSON.stringify(records)).not.toContain("private-");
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
