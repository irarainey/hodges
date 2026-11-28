import type { ReviewModel } from "@workspace/core/contracts";
import { validateReviewModel } from "@workspace/core/repositories";
import type { PreferenceChanges } from "@workspace/core/workspace-preferences";
import { defineStore } from "pinia";
import { computed, ref, toRefs, watch } from "vue";
import { useApiClient } from "../api/injection";
import { setQueueLimit } from "../api/summary-queue";
import { useSession } from "./session";
import { useWorkspaceProfile } from "./workspace-profile";

export const usePreferences = defineStore("preferences", () => {
  const profile = useWorkspaceProfile();
  const {
    autoSummarise,
    autoReviewNewHead,
    autoReviewCommits,
    concurrentReviews,
    reviewLength,
    reviewGuidance,
  } = toRefs(profile.settings);
  watch(concurrentReviews, setQueueLimit, { immediate: true, flush: "sync" });
  const session = useSession();
  const api = useApiClient();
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
  const provider = computed(() =>
    session.status?.mode === "github" ? "github" : session.status?.provider,
  );
  const reviewModel = computed(() =>
    provider.value ? profile.settings.models[provider.value] : undefined,
  );
  const activeModel = computed(
    () =>
      reviewModel.value ??
      session.status?.model ??
      (githubConnection.value ? session.reviewModel : undefined),
  );
  watch(
    [githubConnection, activeModel],
    ([github, id]) => {
      if (github && id) void loadModels();
    },
    { immediate: true },
  );
  const modelLabel = computed(() => {
    const id = activeModel.value;
    if (!githubConnection.value) return id ?? "None";
    return (
      models.value.find((model) => model.id === id)?.name ??
      id ??
      "Copilot default"
    );
  });
  const modelError = ref("");
  const error = ref("");
  async function savePreferences(changes: PreferenceChanges, model?: string) {
    modelError.value = "";
    error.value = "";
    if (model !== undefined) {
      if (!provider.value) {
        modelError.value = "Sign in to choose a review model.";
        return false;
      }
      try {
        changes = {
          ...changes,
          models: {
            [provider.value]:
              validateReviewModel(model.trim() || undefined) ?? null,
          },
        };
      } catch (cause) {
        modelError.value =
          cause instanceof Error ? cause.message : "Invalid model ID.";
        return false;
      }
    }
    try {
      await profile.update(changes);
      if (model !== undefined) session.reviewModel = undefined;
      return true;
    } catch (cause) {
      error.value =
        cause instanceof Error
          ? cause.message
          : "Could not save workspace preferences.";
      if (model !== undefined) modelError.value = error.value;
      return false;
    }
  }
  return {
    githubConnection,
    models,
    modelsLoading,
    modelsError,
    loadModels,
    autoSummarise,
    autoReviewNewHead,
    autoReviewCommits,
    reviewLength,
    reviewGuidance,
    concurrentReviews,
    reviewModel,
    modelLabel,
    savePreferences,
    error,
    modelError,
  };
});
