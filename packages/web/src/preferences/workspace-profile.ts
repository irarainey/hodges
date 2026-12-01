import { appName } from "@workspace/core/contracts";
import {
  parseRepository,
  validateReviewLength,
  validateReviewModel,
} from "@workspace/core/repositories";
import {
  defaultPreferences,
  modelProviders,
  type PreferenceChanges,
  validateWorkspacePreferences,
} from "@workspace/core/workspace-preferences";
import { defineStore } from "pinia";
import { reactive, ref } from "vue";
import { webActivity } from "../api/activity";
import { useApiClient } from "../api/injection";
import { validReviewLimit } from "../api/summary-queue";

const legacyKeys = [
  "repositories",
  "autoSummarise",
  "autoReviewCommits",
  "reviewLength",
  "concurrentReviews",
  ...modelProviders.map((p) => `reviewModel.${p}`),
].map((name) => `${appName}.${name}`);

function legacyPreferences() {
  const values = defaultPreferences();
  let found = false;
  function read(name: string) {
    const value = localStorage.getItem(`${appName}.${name}`);
    if (value !== null) found = true;
    return value;
  }
  const repos = read("repositories");
  if (repos !== null) {
    const urls: unknown = JSON.parse(repos);
    if (!Array.isArray(urls)) throw new Error("Invalid saved repository list.");
    values.repositories = urls.map((url) => parseRepository(url).url);
  }
  const auto = read("autoSummarise");
  if (auto !== null) {
    if (auto !== "true" && auto !== "false")
      throw new Error("Invalid automatic review setting.");
    values.autoSummarise = auto === "true";
  }
  values.reviewLength = validateReviewLength(read("reviewLength") ?? undefined);
  const limit = read("concurrentReviews");
  if (limit !== null) {
    values.concurrentReviews = Number(limit);
    if (!validReviewLimit(values.concurrentReviews))
      throw new Error("Invalid saved review limit.");
  }
  for (const provider of modelProviders) {
    const model = read(`reviewModel.${provider}`);
    if (model !== null) values.models[provider] = validateReviewModel(model);
  }
  return found ? validateWorkspacePreferences(values) : undefined;
}

export const useWorkspaceProfile = defineStore("workspace-profile", () => {
  const api = useApiClient();
  const settings = reactive(defaultPreferences());
  const ready = ref(false);
  const error = ref("");
  const migrationFailed = ref(false);
  const notice = ref("");
  async function load(skipLegacy = false) {
    ready.value = false;
    error.value = "";
    notice.value = "";
    migrationFailed.value = false;
    try {
      let saved = await api.getPreferences();
      if (saved === null) {
        let legacy: ReturnType<typeof legacyPreferences>;
        if (!skipLegacy) {
          try {
            legacy = legacyPreferences();
          } catch (cause) {
            webActivity("importPreferences")("failed");
            migrationFailed.value = true;
            throw new Error(
              "Could not import this device’s old workspace settings.",
              { cause },
            );
          }
        }
        if (legacy || skipLegacy)
          saved = await api.updatePreferences({
            import: legacy ?? defaultPreferences(),
          });
      }
      Object.assign(
        settings,
        saved === null
          ? defaultPreferences()
          : validateWorkspacePreferences(saved),
      );
      if (saved) {
        try {
          for (const key of legacyKeys) localStorage.removeItem(key);
        } catch {
          webActivity("clearOldPreferences")("failed");
          notice.value =
            "Database preferences are in use, but the old device settings could not be removed.";
        }
      }
      ready.value = true;
    } catch (cause) {
      error.value =
        cause instanceof Error
          ? cause.message
          : "Could not load workspace preferences.";
    }
  }
  let pending: Promise<void> | undefined;
  async function update(changes: PreferenceChanges) {
    if (!ready.value)
      throw new Error("Load workspace preferences before saving.");
    const write = async () =>
      Object.assign(
        settings,
        validateWorkspacePreferences(await api.updatePreferences({ changes })),
      );
    // Start the first write immediately (including pagehide); apply later edits in UI order.
    const result = pending ? pending.then(write) : write();
    const tail = result.then(
      () => {},
      () => {},
    );
    pending = tail;
    try {
      await result;
    } finally {
      if (pending === tail) pending = undefined;
    }
  }
  return { settings, ready, error, notice, migrationFailed, load, update };
});
