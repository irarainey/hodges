import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "vue";
import { HttpApiClient } from "../src/api/http";
import { apiKey } from "../src/api/injection";
import { usePreferences } from "../src/stores/preferences";
import { useSession } from "../src/stores/session";

function launch() {
  const pinia = createPinia();
  createApp({}).provide(apiKey, new HttpApiClient()).use(pinia);
  return usePreferences(pinia);
}

afterEach(() => vi.unstubAllGlobals());

it("defaults commit follow-ups on and restores an independent opt-out without enabling automatic PR reviews", () => {
  const values = new Map([["hodges.autoSummarise", "false"]]);
  const setItem = vi.fn((key: string, value: string) => values.set(key, value));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem,
  });
  const prefs = launch();
  expect(prefs.autoReviewCommits).toBe(true);
  expect(prefs.setAutoReviewCommits(false)).toBe(true);
  const next = launch();
  expect(next.autoReviewCommits).toBe(false);
  expect(next.autoSummarise).toBe(false);
  setItem.mockImplementationOnce(() => {
    throw new Error("Storage full");
  });
  expect(next.setAutoReviewCommits(true)).toBe(false);
  expect(next.autoReviewCommits).toBe(false);
  expect(next.commitError).toMatch(/save/);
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
  await prefs.loadModels();
  expect(list).toHaveBeenCalledTimes(1);
  session.status = { mode: "signed-out" };
  session.status = { mode: "github", login: "next" };
  await prefs.loadModels();
  expect(prefs.modelsError).toBe("Catalog unavailable");
  await prefs.loadModels(true);
  finishOld([{ id: "old", name: "Previous account only" }]);
  await first;
  await prefs.loadModels();
  expect(list).toHaveBeenCalledTimes(3);
  expect(prefs.models).toEqual(options);
  expect(prefs.modelsError).toBe("");
});

it("defaults to Medium, remembers a saved length across launches and reports unusable storage", () => {
  const values = new Map<string, string>();
  const setItem = vi.fn((key: string, value: string) => values.set(key, value));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem,
  });
  const first = launch();
  expect(first.reviewLength).toBe("medium");
  expect(first.setReviewLength("long")).toBe(true);
  const next = launch();
  expect(next.reviewLength).toBe("long");
  setItem.mockImplementationOnce(() => {
    throw new Error("storage full");
  });
  expect(next.setReviewLength("short")).toBe(false);
  expect(next.reviewLength).toBe("long");
  expect(next.lengthError).toMatch(/save/);
  values.set("hodges.reviewLength", "invalid");
  const recovered = launch();
  expect(recovered.reviewLength).toBe("medium");
  expect(recovered.lengthError).toMatch(/saved review length/);
});
