import { useMediaQuery } from "@vueuse/core";
import { appName } from "@workspace/core/contracts";
import type { PullSummary } from "@workspace/core/repositories";
import { defineStore } from "pinia";
import { computed, ref, toRef } from "vue";
import { webActivity } from "../api/activity";
import { useUiZoom } from "../app/ui-zoom";
import { useWorkspaceProfile } from "../preferences/workspace-profile";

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
        "The saved divider position is invalid. Resize the queue to replace it.";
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
        "Could not save the divider position. Check storage settings and resize the queue again.";
      if (layoutNotice.value !== notice)
        webActivity("saveDivider")("failed", undefined, error);
      layoutNotice.value = notice;
    }
  }
  const repositories = toRef(profile.settings, "repositories");
  const selectedRepository = computed(
    () => profile.settings.selectedRepository ?? repositories.value[0],
  );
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
  function remember(url: string) {
    return profile.update({ repository: { action: "add", url } });
  }
  function forget(url: string) {
    return profile.update({ repository: { action: "remove", url } });
  }
  return {
    repositories,
    selectedRepository,
    selectRepository,
    repositoryNotice,
    selectedPull,
    narrow,
    diffLayout,
    queueCollapsed,
    queueVisible,
    mobileQueueVisible,
    remember,
    forget,
    layoutNotice,
    readQueueWidth,
    saveQueueWidth,
  };
});
