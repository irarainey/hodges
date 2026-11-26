import { appName } from "@workspace/core/contracts";
import { parseRepository } from "@workspace/core/repositories";
import { defineStore } from "pinia";
import { ref } from "vue";

// Only canonical repository addresses are preferences. Grants never go here.
export const useWorkspace = defineStore("workspace", () => {
  const key = `${appName}.repositories`;
  const repositories = ref<string[]>([]);
  const error = ref("");
  function load() {
    try {
      const raw = localStorage.getItem(key);
      const values: unknown = raw === null ? [] : JSON.parse(raw);
      if (!Array.isArray(values)) throw new Error("Invalid repository list");
      repositories.value = [
        ...new Set(values.map((value) => parseRepository(value).url)),
      ];
      error.value = "";
    } catch {
      error.value =
        "Cannot read the saved repository list. Check this site's storage settings.";
    }
  }
  function remember(url: string) {
    const next = [
      ...new Set([...repositories.value, parseRepository(url).url]),
    ];
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      throw new Error(
        "Cannot save the repository list. Enable storage and try again.",
      );
    }
    repositories.value = next;
  }
  load();
  return { repositories, error, load, remember };
});
