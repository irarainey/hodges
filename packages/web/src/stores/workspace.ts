import { appName } from "@workspace/core/contracts";
import {
  type PullSummary,
  parseRepository,
} from "@workspace/core/repositories";
import { defineStore } from "pinia";
import { ref } from "vue";

export const queueWidth = { min: 21, max: 43, initial: 28 } as const;

function validQueueWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    value >= queueWidth.min &&
    value <= queueWidth.max
  );
}

// Repository grants never go in renderer preferences.
export const useWorkspace = defineStore("workspace", () => {
  const key = `${appName}.repositories`;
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
    } catch {
      layoutNotice.value = "Could not read the saved divider position.";
    }
    return queueWidth.initial;
  }
  function saveQueueWidth(width: number) {
    try {
      localStorage.setItem(widthKey, String(width));
      layoutNotice.value = "";
    } catch {
      layoutNotice.value =
        "Could not save the divider position. Check storage settings and resize the queue again.";
    }
  }
  const repositories = ref<string[]>([]);
  const selectedPull = ref<PullSummary>();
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
  function save(next: string[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      throw new Error(
        "Cannot save the repository list. Enable storage and try again.",
      );
    }
    repositories.value = next;
  }
  function remember(url: string) {
    save([...new Set([...repositories.value, parseRepository(url).url])]);
  }
  function forget(url: string) {
    const canonical = parseRepository(url).url;
    save(repositories.value.filter((item) => item !== canonical));
  }
  load();
  return {
    repositories,
    selectedPull,
    error,
    load,
    remember,
    forget,
    layoutNotice,
    readQueueWidth,
    saveQueueWidth,
  };
});
