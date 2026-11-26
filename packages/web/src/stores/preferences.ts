import { appName } from "@workspace/core/contracts";
import { defineStore } from "pinia";
import { ref } from "vue";

export const usePreferences = defineStore("preferences", () => {
  const key = `${appName}.autoSummarise`;
  const autoSummarise = ref(false);
  const error = ref("");
  try {
    const value = localStorage.getItem(key);
    autoSummarise.value = value === null || value === "true";
    if (value !== null && value !== "true" && value !== "false")
      error.value =
        "The saved summary preference is invalid. Choose a new setting.";
  } catch {
    error.value = "Couldn't read preferences. Automatic summaries are off.";
  }

  function setAutoSummarise(enabled: boolean) {
    autoSummarise.value = enabled;
    try {
      localStorage.setItem(key, String(enabled));
      error.value = "";
    } catch {
      error.value =
        "Your choice applies now, but couldn't be saved for the next launch.";
    }
  }

  return { autoSummarise, setAutoSummarise, error };
});
