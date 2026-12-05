import type { ReviewModel } from "@workspace/core/contracts";
import { reviewModelProfile } from "@workspace/core/repositories";
import type { PreferenceChanges } from "@workspace/core/workspace-preferences";
import { defineStore } from "pinia";
import { computed, ref, toRefs, watch } from "vue";
import { useSession } from "../account/session";
import { useApiClient } from "../api/injection";
import { setQueueLimit } from "../api/summary-queue";
import { useWorkspaceProfile } from "./workspace-profile";

export const usePreferences = defineStore("preferences", () => {
  const profile = useWorkspaceProfile();
  const {
    autoRefreshPulls,
    pullTimestamp,
    pullOpenedFormat,
    autoLoadDescriptionImages,
    showInlineComments,
    pullRefreshMinutes,
    autoSummarise,
    autoReviewNewHead,
    autoReviewDescription,
    concurrentReviews,
    reviewLength,
    reviewGuidance,
  } = toRefs(profile.settings);
  watch(concurrentReviews, setQueueLimit, { immediate: true, flush: "sync" });
  const session = useSession();
  const api = useApiClient();
  const githubConnection = computed(() =>
    session.connected && session.status?.mode === "github"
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
  const selectedModels = computed(() => reviewModel.value?.split(",") ?? [""]);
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
    if (!activeModel.value)
      return githubConnection.value ? "Copilot default" : "None";
    return (reviewModel.value ? selectedModels.value : [activeModel.value])
      .map(
        (id) =>
          (githubConnection.value &&
            models.value.find((model) => model.id === id)?.name) ||
          id,
      )
      .join(" / ");
  });
  const modelError = ref("");
  const error = ref("");
  watch(
    () => session.connected,
    () => {
      modelError.value = "";
      error.value = "";
    },
  );
  function modelsChanged(selection: readonly string[]) {
    return (
      selection.length !== selectedModels.value.length ||
      selection.some((id, i) => id.trim() !== selectedModels.value[i])
    );
  }
  async function savePreferences(
    changes: PreferenceChanges,
    selection?: string[],
  ) {
    modelError.value = "";
    error.value = "";
    if (selection !== undefined) {
      if (!provider.value) {
        modelError.value = "Sign in to choose a review model.";
        return false;
      }
      try {
        changes = {
          ...changes,
          models: {
            [provider.value]:
              reviewModelProfile(selection.map((id) => id.trim())) ?? null,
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
      if (selection !== undefined) session.reviewModel = undefined;
      return true;
    } catch (cause) {
      error.value =
        cause instanceof Error
          ? cause.message
          : "Could not save workspace preferences.";
      if (selection !== undefined) modelError.value = error.value;
      return false;
    }
  }
  return {
    githubConnection,
    models,
    modelsLoading,
    modelsError,
    loadModels,
    autoRefreshPulls,
    pullTimestamp,
    pullOpenedFormat,
    autoLoadDescriptionImages,
    showInlineComments,
    pullRefreshMinutes,
    autoSummarise,
    autoReviewNewHead,
    autoReviewDescription,
    reviewLength,
    reviewGuidance,
    concurrentReviews,
    reviewModel,
    selectedModels,
    modelsChanged,
    modelLabel,
    savePreferences,
    error,
    modelError,
  };
});
