import { useMediaQuery } from "@vueuse/core";
import { appName } from "@workspace/core/contracts";
import type {
  PullSummary,
  RepositoryInput,
} from "@workspace/core/repositories";
import { defineStore } from "pinia";
import { computed, ref, toRef } from "vue";
import { useSession } from "../account/session";
import { webActivity } from "../api/activity";
import { useApiClient } from "../api/injection";
import { useUiZoom } from "../app/ui-zoom";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { requestTerms } from "../repository/provider-presentation";

export const queueWidth = { min: 21, max: 43, initial: 25 } as const;

function validQueueWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    value >= queueWidth.min &&
    value <= queueWidth.max
  );
}

// Repository grants never go in renderer preferences.
export const useWorkspace = defineStore("workspace", () => {
  const profile = useWorkspaceProfile();
  const session = useSession();
  const api = useApiClient();
  const widthKey = `${appName}.queueWidthPercent`;
  const layoutNotice = ref("");
  function readQueueWidth() {
    try {
      const raw = localStorage.getItem(widthKey);
      // Existing installations used the splitter's debounced autosave.
      const width: unknown =
        raw !== null
          ? Number(raw)
          : JSON.parse(
              localStorage.getItem(`reka:${appName}.review-workspace`) ??
                "null",
            )?.["review-detail,review-queue"]?.layout?.[0];
      if (width === undefined) return queueWidth.initial;
      if (validQueueWidth(width)) return width;
      layoutNotice.value =
        "The saved divider position is invalid. Drag the divider to set a new position.";
    } catch (error) {
      layoutNotice.value = "Could not read the saved divider position.";
      webActivity("restoreDivider")("failed", undefined, error);
      return queueWidth.initial;
    }
    webActivity("restoreDivider")("failed");
    return queueWidth.initial;
  }
  function saveQueueWidth(width: number) {
    try {
      localStorage.setItem(widthKey, String(width));
      layoutNotice.value = "";
    } catch (error) {
      const notice =
        "Could not save the divider position. Check your storage settings and drag the divider again.";
      if (layoutNotice.value !== notice)
        webActivity("saveDivider")("failed", undefined, error);
      layoutNotice.value = notice;
    }
  }
  const repositories = toRef(profile.settings, "repositories");
  const connectedRepositories = computed(() => {
    const granted = new Set(
      session.connected ? session.status?.connectedRepositories : [],
    );
    return repositories.value.filter((url) => granted.has(url));
  });
  const selectedRepository = computed(() => {
    const saved = profile.settings.selectedRepository;
    return saved && connectedRepositories.value.includes(saved)
      ? saved
      : connectedRepositories.value[0];
  });
  const repositoryNotice = ref("");
  async function selectRepository(url: string) {
    repositoryNotice.value = "";
    try {
      await profile.update({ selectedRepository: url });
    } catch (cause) {
      repositoryNotice.value =
        cause instanceof Error
          ? cause.message
          : "Could not save the selected repository.";
    }
  }
  const selectedPull = ref<PullSummary>();
  const clearingReviewData = ref(false);
  async function clearReviewData() {
    if (clearingReviewData.value)
      throw new Error("Local review data is already being cleared.");
    clearingReviewData.value = true;
    try {
      await api.clearReviewData();
    } finally {
      clearingReviewData.value = false;
    }
  }
  const zoom = useUiZoom();
  const narrow = useMediaQuery(() => `(max-width: ${760 * zoom.factor}px)`);
  const diffLayout = ref<"inline" | "split">();
  const queueCollapsed = ref(false);
  const mobileQueueVisible = ref(true);
  const queueVisible = computed({
    get: () =>
      narrow.value ? mobileQueueVisible.value : !queueCollapsed.value,
    set: (visible: boolean) => {
      if (narrow.value) mobileQueueVisible.value = visible;
      else queueCollapsed.value = !visible;
    },
  });
  async function connectRepository(input: RepositoryInput) {
    const status = session.status;
    if (!status || !session.connected)
      throw new Error("Connect a model account first.");
    const url = await api.connectRepository(input);
    if (session.status !== status)
      throw new Error("The account changed. Check repository access again.");
    status.connectedRepositories = [
      ...new Set([...(status.connectedRepositories ?? []), url]),
    ];
    await profile.update({ repository: { action: "add", url } });
  }
  function forget(url: string) {
    if (session.status?.connectedRepositories)
      session.status.connectedRepositories =
        session.status.connectedRepositories.filter((saved) => saved !== url);
    return profile.update({ repository: { action: "remove", url } });
  }
  function moveRepository(url: string, target: string) {
    return profile.update({ repository: { action: "move", url, target } });
  }
  return {
    repositories,
    connectedRepositories,
    selectedRepository,
    terms: computed(() => requestTerms(selectedRepository.value)),
    selectRepository,
    repositoryNotice,
    selectedPull,
    clearingReviewData,
    clearReviewData,
    narrow,
    diffLayout,
    queueCollapsed,
    queueVisible,
    mobileQueueVisible,
    connectRepository,
    moveRepository,
    forget,
    layoutNotice,
    readQueueWidth,
    saveQueueWidth,
  };
});
