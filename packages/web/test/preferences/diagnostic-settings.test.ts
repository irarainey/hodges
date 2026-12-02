import { SqliteStore } from "@workspace/core/sqlite-store";
import { workspacePreferences } from "@workspace/core/workspace-preferences";
import { createPinia } from "pinia";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createApp } from "vue";
import { webActivity } from "../../src/api/activity";
import { watchHostedDiagnostics } from "../../src/api/hosted-diagnostics";
import { HttpApiClient } from "../../src/api/http";
import { apiKey } from "../../src/api/injection";
import { useDiagnosticSettings } from "../../src/preferences/diagnostic-settings";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture(initiallyEnabled: boolean) {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", {
    removeItem: () => {
      throw new Error("private-storage-error");
    },
  });
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const server = workspacePreferences(db.scope("workspace"));
  server.update({ changes: { diagnosticLogging: initiallyEnabled } });
  const api = new HttpApiClient();
  vi.spyOn(api, "getPreferences").mockImplementation(async () => server.read());
  vi.spyOn(api, "updatePreferences").mockImplementation(async (input) =>
    server.update(input),
  );
  const send = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(null, { status: 204 }),
  );
  vi.stubGlobal("fetch", send);
  const app = createApp({}).provide(apiKey, api).use(createPinia());
  const { profile, dialog } = app.runWithContext(() => ({
    profile: useWorkspaceProfile(),
    dialog: useDiagnosticSettings(),
  }));
  const stop = watchHostedDiagnostics(profile, () =>
    webActivity("restoreZoom")("failed"),
  );
  onTestFinished(stop);
  const output = () => send.mock.calls.map(([, init]) => init.body).join("");
  return { profile, dialog, server, output };
}

it("reports startup failures only after the host confirms existing consent", async () => {
  const { profile, output } = fixture(true);
  expect(output()).toBe("");
  await profile.load();
  await vi.waitFor(() => expect(output()).toContain("clearOldPreferences"));
  expect(output()).toContain("restoreZoom");
  expect(output()).not.toContain("private-storage-error");
});

it("reads consent changed in another tab, updates the renderer sink and can switch it off", async () => {
  const { profile, server, dialog, output } = fixture(false);
  await profile.load();
  expect(output()).toBe("");
  server.update({ changes: { diagnosticLogging: true } });
  await dialog.reset();
  expect(dialog.enabled.value).toBe(true);
  webActivity("openWorkspace")("completed");
  await vi.waitFor(() => expect(output()).toContain("openWorkspace"));
  expect(output()).not.toMatch(/restoreZoom|clearOldPreferences/);
  dialog.enabled.value = false;
  expect(await dialog.save()).toBe(true);
  expect(server.diagnosticsEnabled()).toBe(false);
  const before = output();
  webActivity("openSetup")("completed");
  await Promise.resolve();
  expect(output()).toBe(before);
});
