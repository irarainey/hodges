import { appName } from "@workspace/core/contracts";
import { validateReviewModel } from "@workspace/core/repositories";
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { useSession } from "./session";

export const usePreferences = defineStore("preferences", () => {
  const key = `${appName}.autoSummarise`;
  const autoSummarise = ref(false);
  const error = ref("");
  const session = useSession();
  const modelKey = computed(() => {
    const status = session.status;
    if (status && status.mode !== "signed-out")
      return `${appName}.reviewModel.${status.provider ?? status.mode}`;
  });
  const reviewModel = ref<string>();
  const modelError = ref("");
  watch(
    modelKey,
    (key) => {
      reviewModel.value = undefined;
      modelError.value = "";
      if (!key) return;
      try {
        reviewModel.value = validateReviewModel(
          localStorage.getItem(key) ?? undefined,
        );
      } catch {
        modelError.value =
          "Couldn't read the saved review model. Choose a model or save the default.";
      }
    },
    { immediate: true, flush: "sync" },
  );

  function setReviewModel(value: string) {
    const key = modelKey.value;
    if (!key) return false;
    let model: string | undefined;
    try {
      model = validateReviewModel(value.trim() || undefined);
    } catch (cause) {
      modelError.value =
        cause instanceof Error ? cause.message : "Invalid model ID.";
      return false;
    }
    try {
      if (model) localStorage.setItem(key, model);
      else localStorage.removeItem(key);
    } catch {
      modelError.value =
        "Couldn't save the review model. Check this site's storage settings.";
      return false;
    }
    if (reviewModel.value !== model) session.reviewModel = undefined;
    reviewModel.value = model;
    modelError.value = "";
    return true;
  }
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
    try {
      localStorage.setItem(key, String(enabled));
      autoSummarise.value = enabled;
      error.value = "";
      return true;
    } catch {
      error.value =
        "Couldn't save automatic reviews. Check this site's storage settings.";
      return false;
    }
  }

  return {
    autoSummarise,
    setAutoSummarise,
    error,
    reviewModel,
    setReviewModel,
    modelError,
  };
});
