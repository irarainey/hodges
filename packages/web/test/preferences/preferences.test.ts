import { SqliteStore } from "@workspace/core/sqlite-store";
import {
  defaultPreferences,
  workspacePreferences,
} from "@workspace/core/workspace-preferences";
import { createPinia } from "pinia";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { createApp, nextTick } from "vue";
import { useSession } from "../../src/account/session";
import { HttpApiClient } from "../../src/api/http";
import { apiKey } from "../../src/api/injection";
import { usePreferences } from "../../src/preferences/preferences";
import { useWorkspaceProfile } from "../../src/preferences/workspace-profile";

function launch(api: HttpApiClient) {
  const pinia = createPinia();
  createApp({}).provide(apiKey, api).use(pinia);
  return {
    prefs: usePreferences(pinia),
    profile: useWorkspaceProfile(pinia),
    session: useSession(pinia),
  };
}

afterEach(() => vi.unstubAllGlobals());

it("imports device preferences only once, does not drop them on failure, and prefers the database on reopen", async () => {
  const url = "https://github.com/acme/repo";
  const values = new Map([
    ["hodges.autoSummarise", "false"],
    ["hodges.autoReviewCommits", "false"],
    ["hodges.reviewLength", "long"],
    ["hodges.concurrentReviews", "2"],
    ["hodges.reviewModel.github", "fixture-model"],
    ["hodges.reviewModel.azure", "deployment"],
    ["hodges.repositories", JSON.stringify([url])],
    ["hodges.theme", "light"],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
  });
  const api = new HttpApiClient();
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const saved = workspacePreferences(db.scope("test-profile"));
  vi.spyOn(api, "getPreferences").mockImplementation(async () => saved.read());
  const put = vi
    .spyOn(api, "updatePreferences")
    .mockRejectedValueOnce(new Error("Database unavailable"))
    .mockImplementation(async (input) => saved.update(input));
  const { profile, prefs, session } = launch(api);
  await profile.load();
  expect(profile.ready).toBe(false);
  expect(values.size).toBe(8);
  await profile.load();
  expect(profile.ready).toBe(true);
  expect(profile.settings).toEqual({
    diagnosticLogging: false,
    fileRiskFilters: [],
    pullFilters: {},
    pullSorts: {},
    autoRefreshPulls: true,
    pullTimestamp: "opened",
    pullOpenedFormat: "relative",
    autoLoadDescriptionImages: true,
    showInlineComments: true,
    pullRefreshMinutes: 5,
    autoSummarise: false,
    autoReviewNewHead: true,
    autoReviewDescription: true,
    concurrentReviews: 2,
    reviewLength: "long",
    reviewGuidance: "",
    models: { github: "fixture-model", azure: "deployment" },
    repositories: [url],
    selectedBranches: {},
    repositoryPreferences: {},
    selectedRepository: url,
  });
  expect([...values.keys()]).toEqual(["hodges.theme"]);
  session.status = { mode: "github" };
  expect(prefs.reviewModel).toBe("fixture-model");
  expect(
    await prefs.savePreferences(
      {
        autoRefreshPulls: false,
        pullTimestamp: "updated",
        pullOpenedFormat: "date-time",
        autoLoadDescriptionImages: false,
        showInlineComments: false,
        pullRefreshMinutes: 20,
        autoReviewNewHead: false,
        autoReviewDescription: false,
        reviewGuidance: "  Explain compatibility.  ",
      },
      [""],
    ),
  ).toBe(true);
  expect(prefs.reviewModel).toBeUndefined();
  values.set("hodges.autoReviewCommits", "false");
  const next = launch(api);
  await next.profile.load();
  expect(next.prefs.autoRefreshPulls).toBe(false);
  expect(next.prefs.pullTimestamp).toBe("updated");
  expect(next.prefs.pullOpenedFormat).toBe("date-time");
  expect(next.prefs.autoLoadDescriptionImages).toBe(false);
  expect(next.prefs.showInlineComments).toBe(false);
  expect(next.prefs.pullRefreshMinutes).toBe(20);
  expect(next.prefs.autoReviewNewHead).toBe(false);
  expect(next.prefs.autoReviewDescription).toBe(false);
  expect(next.prefs.autoSummarise).toBe(false);
  expect(next.prefs.reviewGuidance).toBe("Explain compatibility.");
  next.session.status = { mode: "byok", provider: "azure" };
  expect(next.prefs.reviewModel).toBe("deployment");
  put.mockRejectedValueOnce(new Error("Could not save"));
  expect(await next.prefs.savePreferences({ reviewLength: "short" })).toBe(
    false,
  );
  expect(next.prefs.reviewLength).toBe("long");
  expect(next.prefs.error).toMatch(/save/);
});

it("defaults head and description rechecks on for existing preferences without overriding a manual-only workspace", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("profile");
  const {
    autoRefreshPulls: _poll,
    pullTimestamp: _timestamp,
    pullOpenedFormat: _openedFormat,
    autoLoadDescriptionImages: _loadImages,
    showInlineComments: _comments,
    pullRefreshMinutes: _minutes,
    autoReviewNewHead: _,
    autoReviewDescription: _description,
    pullFilters: _filters,
    fileRiskFilters: _fileFilters,
    pullSorts: _sorts,
    reviewGuidance: _guidance,
    ...old
  } = defaultPreferences();
  scope.set("workspace", "preferences", "v1", {
    ...old,
    autoSummarise: false,
    autoReviewCommits: true,
  });
  const prefs = workspacePreferences(scope);
  expect(prefs.read()).not.toHaveProperty("autoReviewCommits");
  expect(prefs.read()).toMatchObject({
    fileRiskFilters: [],
    pullSorts: {},
    autoRefreshPulls: true,
    pullTimestamp: "opened",
    pullOpenedFormat: "relative",
    autoLoadDescriptionImages: true,
    showInlineComments: true,
    pullRefreshMinutes: 5,
    autoSummarise: false,
    autoReviewNewHead: true,
    autoReviewDescription: true,
    reviewGuidance: "",
  });

  expect(() =>
    prefs.update({ changes: { autoReviewNewHead: "false" } }),
  ).toThrow("Invalid workspace preferences");
  expect(() =>
    prefs.update({ changes: { autoReviewDescription: "false" } }),
  ).toThrow("Invalid workspace preferences");
  expect(() =>
    prefs.update({ changes: { autoRefreshPulls: "false" } }),
  ).toThrow("Invalid workspace preferences");
  expect(() =>
    prefs.update({ changes: { autoLoadDescriptionImages: "false" } }),
  ).toThrow("Invalid workspace preferences");
  expect(() =>
    prefs.update({ changes: { showInlineComments: "false" } }),
  ).toThrow("Invalid workspace preferences");
  for (const pullRefreshMinutes of [0, 3, 31, "5", null])
    expect(() => prefs.update({ changes: { pullRefreshMinutes } })).toThrow(
      "Invalid workspace preferences",
    );
  expect(() =>
    prefs.update({ changes: { pullOpenedFormat: "minutes" } }),
  ).toThrow("Invalid workspace preferences");
  expect(() =>
    prefs.update({ changes: { pullTimestamp: "refreshed" } }),
  ).toThrow("Invalid workspace preferences");
  for (const reviewGuidance of [123, "x".repeat(2001)]) {
    expect(() => prefs.update({ changes: { reviewGuidance } })).toThrow(
      "Review guidance",
    );
  }
  prefs.update({ changes: { reviewGuidance: "Explain compatibility." } });
  expect(
    prefs.update({ changes: { reviewGuidance: "  " } }).reviewGuidance,
  ).toBe("");
});

it("rejects unknown sort options and sort changes for a removed repository", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const prefs = workspacePreferences(db.scope("sort"));
  const url = "https://github.com/example/private-repo";
  prefs.update({ changes: { repository: { action: "add", url } } });
  const save = (sort: unknown) =>
    prefs.update({ changes: { repositorySort: { url, sort } } });
  for (const sort of [
    { field: "title", direction: "ascending" },
    { field: "age", direction: "newest" },
  ])
    expect(() => save(sort)).toThrow("Invalid workspace preferences");
  prefs.update({ changes: { repository: { action: "remove", url } } });
  expect(() => save({ field: "age", direction: "ascending" })).toThrow(
    "no longer in the workspace",
  );
});

it("shares discovery between model pickers and ignores a list from a disconnected account", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  const api = new HttpApiClient();
  const options = [{ id: "new-model", name: "Current account model" }];
  let finishOld!: (value: typeof options) => void;
  const list = vi
    .spyOn(api, "listReviewModels")
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishOld = resolve;
      }),
    )
    .mockRejectedValueOnce(new Error("Catalog unavailable"))
    .mockResolvedValue(options);
  const pinia = createPinia();
  createApp({}).provide(apiKey, api).use(pinia);
  const session = useSession(pinia);
  const prefs = usePreferences(pinia);
  session.status = { mode: "github", login: "first" };
  const first = prefs.loadModels();
  expect(prefs.modelLabel).toBe("Checking availability…");
  await prefs.loadModels();
  expect(list).toHaveBeenCalledTimes(1);
  session.status = { mode: "signed-out" };
  session.status = { mode: "github", login: "next" };
  await prefs.loadModels();
  expect(prefs.modelsError).toBe("Catalog unavailable");
  expect(prefs.modelLabel).toBe("Copilot default");
  await prefs.loadModels(true);
  finishOld([{ id: "old", name: "Previous account only" }]);
  await first;
  await prefs.loadModels();
  expect(list).toHaveBeenCalledTimes(3);
  expect(prefs.models).toEqual(options);
  expect(prefs.modelsError).toBe("");
});

it("uses the picker names for the status bar and review credits without opening preferences", async () => {
  const api = new HttpApiClient();
  const catalog = [
    { id: "gpt-5.2", name: "GPT-5.2" },
    { id: "claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
  ];
  let finish!: (models: typeof catalog) => void;
  const list = vi.spyOn(api, "listReviewModels").mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { profile, prefs, session } = launch(api);
  session.status = { mode: "github" };
  expect(prefs.modelLabel).toBe("Copilot default");
  expect(list).not.toHaveBeenCalled();
  profile.settings.models.github = catalog[1].id;
  const credits = prefs.useModelNames(() => [catalog[1].id, catalog[0].id]);
  expect(prefs.modelLabel).toBe("Checking availability…");
  expect(credits.value).toBeUndefined();
  expect(list).toHaveBeenCalledOnce();
  finish(catalog);
  await vi.waitFor(() =>
    expect(credits.value).toEqual([catalog[1].name, catalog[0].name]),
  );
  expect(prefs.modelLabel).toBe(catalog[1].name);
  expect(prefs.reviewModel).toBe(catalog[1].id);
  delete profile.settings.models.github;
  expect(prefs.modelLabel).toBe("Copilot default");
  session.reviewModel = catalog[0].id;
  expect(prefs.modelLabel).toBe(catalog[0].name);
  profile.settings.models.github = "no-longer-listed";
  expect(prefs.modelLabel).toBe("no-longer-listed (unavailable)");
  session.status = { mode: "byok", provider: "azure", model: catalog[0].id };
  expect(prefs.modelLabel).toBe(catalog[0].id);
  expect(credits.value).toEqual([catalog[1].id, catalog[0].id]);
  expect(list).toHaveBeenCalledOnce();
});

it("resolves a saved report's contributors independently of the current selection and recovers from discovery failure", async () => {
  const api = new HttpApiClient();
  const list = vi
    .spyOn(api, "listReviewModels")
    .mockRejectedValueOnce(new Error("Catalog unavailable"))
    .mockResolvedValue([{ id: "saved-model", name: "Saved Model" }]);
  const { prefs, session } = launch(api);
  session.status = { mode: "github" };
  const names = prefs.useModelNames(() => ["saved-model", "retired-model"]);
  await vi.waitFor(() => expect(prefs.modelsError).toBe("Catalog unavailable"));
  expect(names.value).toEqual(["saved-model", "retired-model"]);
  await prefs.loadModels(true);
  expect(names.value).toEqual(["Saved Model", "retired-model"]);
  expect(prefs.modelLabel).toBe("Copilot default");
  expect(list).toHaveBeenCalledTimes(2);
});

it("refreshes availability without changing the saved panel or treating a failed lookup as a removal", async () => {
  const api = new HttpApiClient();
  const primary = { id: "lead", name: "Primary" };
  const second = { id: "second", name: "Second" };
  vi.spyOn(api, "listReviewModels")
    .mockResolvedValueOnce([second])
    .mockRejectedValueOnce(new Error("Catalog offline"))
    .mockResolvedValueOnce([primary, second]);
  const { prefs, profile, session } = launch(api);
  profile.settings.models.github = "lead,second";
  session.status = { mode: "github" };
  await vi.waitFor(() =>
    expect(prefs.modelLabel).toBe("lead (unavailable) / Second"),
  );
  expect(prefs.unavailableModels(prefs.selectedModels)).toEqual(["lead"]);
  await prefs.loadModels(true);
  expect(prefs.modelsError).toBe("Catalog offline");
  expect(prefs.unavailableModels(prefs.selectedModels)).toEqual([]);
  await prefs.loadModels(true);
  expect(prefs.unavailableModels(prefs.selectedModels)).toEqual([]);
  expect(prefs.modelLabel).toBe("Primary / Second");
  expect(prefs.reviewModel).toBe("lead,second");
});

it("does not enable the workspace when a legacy opt-out cannot be read", async () => {
  const api = new HttpApiClient();
  vi.spyOn(api, "getPreferences").mockResolvedValue(null);
  const write = vi.spyOn(api, "updatePreferences");
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("Storage disabled");
    },
  });
  const { profile } = launch(api);
  await profile.load();
  expect(profile.ready).toBe(false);
  expect(profile.migrationFailed).toBe(true);
  expect(write).not.toHaveBeenCalled();
});

it("persists one to three distinct models per connection and displays their catalog names in lead order", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, removeItem: vi.fn() });
  const api = new HttpApiClient();
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const saved = workspacePreferences(db.scope("panel-profile"));
  vi.spyOn(api, "getPreferences").mockImplementation(async () => saved.read());
  vi.spyOn(api, "updatePreferences").mockImplementation(async (input) =>
    saved.update(input),
  );
  vi.spyOn(api, "listReviewModels").mockResolvedValue([
    { id: "a", name: "Alpha" },
    { id: "b", name: "Beta" },
    { id: "c", name: "Gamma" },
  ]);
  const { prefs, profile, session } = launch(api);
  await profile.load();
  session.status = { mode: "github" };
  expect(prefs.selectedModels).toEqual([""]);
  await prefs.loadModels();
  expect(await prefs.savePreferences({}, ["b", "a", "c"])).toBe(true);
  await nextTick();
  expect(prefs.modelLabel).toBe("Beta / Alpha / Gamma");
  for (const invalid of [
    [],
    ["a", ""],
    ["a", "a"],
    ["a", "b", "c", "d"],
    ["a,b"],
  ])
    expect(await prefs.savePreferences({}, invalid)).toBe(false);
  const reopened = launch(api);
  await reopened.profile.load();
  reopened.session.status = { mode: "github" };
  expect(reopened.prefs.selectedModels).toEqual(["b", "a", "c"]);
  reopened.session.status = {
    mode: "byok",
    provider: "azure",
    model: "my-deployment",
  };
  expect(reopened.prefs.modelLabel).toBe("my-deployment");
  expect(await prefs.savePreferences({}, ["a"])).toBe(true);
  expect(prefs.modelLabel).toBe("Alpha");
});
