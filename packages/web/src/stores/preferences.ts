import {
  appName,
  defaultReviewConcurrency,
  defaultReviewLength,
  type ReviewLength,
  type ReviewModel,
  reviewConcurrency,
} from "@workspace/core/contracts";
import {
  validateReviewLength,
  validateReviewModel,
} from "@workspace/core/repositories";
import { defineStore } from "pinia";
import { computed, ref, watch } from "vue";
import { useApiClient } from "../api/injection";
import { setQueueLimit, validReviewLimit } from "../api/summary-queue";
import { useSession } from "./session";

function automaticSetting(name: string, label: string) {
  const key = `${appName}.${name}`;
  const enabled = ref(false);
  const error = ref("");
  try {
    const value = localStorage.getItem(key);
    enabled.value = value === null || value === "true";
    if (value !== null && value !== "true" && value !== "false")
      error.value = `The saved ${label} setting is invalid. Choose a new setting.`;
  } catch {
    error.value = `Couldn't read the ${label} setting. It is off.`;
  }
  function save(value: boolean) {
    try {
      localStorage.setItem(key, String(value));
      enabled.value = value;
      error.value = "";
      return true;
    } catch {
      error.value = `Couldn't save the ${label} setting. Check this site's storage settings.`;
      return false;
    }
  }
  return { enabled, error, save };
}

export const usePreferences = defineStore("preferences", () => {
  const api = useApiClient();
  const automatic = automaticSetting("autoSummarise", "automatic review");
  const commits = automaticSetting(
    "autoReviewCommits",
    "automatic commit review",
  );
  const lengthKey = `${appName}.reviewLength`;
  const reviewLength = ref<ReviewLength>(defaultReviewLength);
  const lengthError = ref("");
  try {
    reviewLength.value = validateReviewLength(
      localStorage.getItem(lengthKey) ?? undefined,
    );
  } catch {
    lengthError.value = "Couldn't read the saved review length. Using Medium.";
  }
  function setReviewLength(value: ReviewLength) {
    try {
      const length = validateReviewLength(value);
      localStorage.setItem(lengthKey, length);
      reviewLength.value = length;
      lengthError.value = "";
      return true;
    } catch {
      lengthError.value =
        "Couldn't save the review length. Check storage settings and try again.";
      return false;
    }
  }
  const limitKey = `${appName}.concurrentReviews`;
  const concurrentReviews = ref<number>(defaultReviewConcurrency);
  const limitError = ref("");
  try {
    const raw = localStorage.getItem(limitKey);
    if (raw !== null) {
      const value = Number(raw);
      if (!validReviewLimit(value))
        throw new Error("Invalid saved review limit");
      concurrentReviews.value = value;
    }
  } catch {
    concurrentReviews.value = 1;
    limitError.value =
      "Couldn't read the concurrent review setting. Using one review at a time.";
  }
  setQueueLimit(concurrentReviews.value);
  async function setConcurrentReviews(value: number) {
    if (!validReviewLimit(value)) {
      limitError.value = `Choose between 1 and ${reviewConcurrency} concurrent reviews.`;
      return false;
    }
    if (session.status && session.status.mode !== "signed-out") {
      try {
        await api.setReviewConcurrency(value);
      } catch {
        limitError.value =
          "Couldn't apply the concurrent review limit to the host. Try again.";
        return false;
      }
    }
    try {
      localStorage.setItem(limitKey, String(value));
    } catch {
      limitError.value =
        "Couldn't save the concurrent review setting. Check this site's storage settings.";
      return false;
    }
    concurrentReviews.value = value;
    setQueueLimit(value);
    limitError.value = "";
    return true;
  }
  const session = useSession();
  const githubConnection = computed(() =>
    session.status?.mode === "github"
      ? `github:${session.status.login ?? ""}:${session.githubReconnects}`
      : undefined,
  );
  const models = ref<ReviewModel[]>([]);
  const modelsLoading = ref(false);
  const modelsError = ref("");
  let catalog: Promise<ReviewModel[]> | undefined;
  watch(
    githubConnection,
    () => {
      catalog = undefined;
      models.value = [];
      modelsLoading.value = false;
      modelsError.value = "";
    },
    { flush: "sync" },
  );
  async function loadModels(retry = false) {
    if (!githubConnection.value || (catalog && !(retry && modelsError.value)))
      return;
    const request = api.listReviewModels();
    catalog = request;
    modelsLoading.value = true;
    modelsError.value = "";
    try {
      const options = await request;
      if (catalog === request) models.value = options;
    } catch (cause) {
      if (catalog === request)
        modelsError.value =
          cause instanceof Error
            ? cause.message
            : "Could not load review models.";
    } finally {
      if (catalog === request) modelsLoading.value = false;
    }
  }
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
  return {
    githubConnection,
    models,
    modelsLoading,
    modelsError,
    loadModels,
    autoSummarise: automatic.enabled,
    setAutoSummarise: automatic.save,
    error: automatic.error,
    autoReviewCommits: commits.enabled,
    setAutoReviewCommits: commits.save,
    commitError: commits.error,
    reviewLength,
    setReviewLength,
    lengthError,
    concurrentReviews,
    setConcurrentReviews,
    limitError,
    reviewModel,
    setReviewModel,
    modelError,
  };
});
