import { appName } from "@workspace/core/contracts";
import { ref } from "vue";
import { webActivity } from "../api/activity";

export const queueWidth = { min: 21, max: 43, initial: 25 };
export const branchHeight = { min: 20, max: 75, initial: 25 };

export function useDividerPosition(
  key: "queueWidthPercent" | "branchHeightPercent",
) {
  const bounds = key === "queueWidthPercent" ? queueWidth : branchHeight;
  const storageKey = `${appName}.${key}`;
  const notice = ref("");
  function read() {
    try {
      const raw = localStorage.getItem(storageKey);
      let size: unknown = raw === null ? undefined : Number(raw);
      if (size === undefined && key === "queueWidthPercent") {
        // Existing installations used the splitter's debounced width autosave.
        size = JSON.parse(
          localStorage.getItem(`reka:${appName}.review-workspace`) ?? "null",
        )?.["review-detail,review-queue"]?.layout?.[0];
      }
      if (size === undefined) return bounds.initial;
      if (typeof size === "number" && size >= bounds.min && size <= bounds.max)
        return size;
      notice.value =
        "The saved divider position is invalid. Drag the divider to set a new position.";
      webActivity("restoreDivider")("failed");
    } catch (error) {
      notice.value = "Could not read the saved divider position.";
      webActivity("restoreDivider")("failed", undefined, error);
    }
    return bounds.initial;
  }
  function save(size: number) {
    try {
      localStorage.setItem(storageKey, String(size));
      notice.value = "";
      return true;
    } catch (error) {
      const message =
        "Could not save the divider position. Check your storage settings and drag the divider again.";
      if (notice.value !== message)
        webActivity("saveDivider")("failed", undefined, error);
      notice.value = message;
      return false;
    }
  }
  return { read, save, notice };
}
