import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "vue";
import { HttpApiClient } from "../src/api/http";
import { apiKey } from "../src/api/injection";
import { usePreferences } from "../src/stores/preferences";

function launch() {
  const pinia = createPinia();
  createApp({}).provide(apiKey, new HttpApiClient()).use(pinia);
  return usePreferences(pinia);
}

afterEach(() => vi.unstubAllGlobals());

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
