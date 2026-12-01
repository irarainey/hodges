import { appName } from "@workspace/core/contracts";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { webActivity } from "../api/activity";

const steps = [50, 58, 69, 83, 100, 120, 144, 173, 200];
const normal = steps.indexOf(100);
const storageKey = `${appName}.uiZoom`;

export const useUiZoom = defineStore("ui-zoom", () => {
  const index = ref(normal);
  const percent = computed(() => steps[index.value]);
  const notice = ref("");
  function restore() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === null) return;
      const i = steps.indexOf(Number(saved));
      if (i !== -1) index.value = i;
      else {
        webActivity("restoreZoom")("failed");
        notice.value = "The saved zoom is invalid. Using 100%.";
      }
    } catch {
      webActivity("restoreZoom")("failed");
      notice.value = "Could not read the saved zoom for this device.";
    }
  }
  function set(i: number) {
    if (i === index.value || i < 0 || i >= steps.length) return;
    index.value = i;
    try {
      if (i === normal) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(percent.value));
      webActivity("saveZoom")("completed");
      notice.value = "";
    } catch {
      webActivity("saveZoom")("failed");
      notice.value = "Zoom changed, but could not be saved on this device.";
    }
  }
  function shortcut(
    event: Pick<
      KeyboardEvent,
      | "key"
      | "ctrlKey"
      | "metaKey"
      | "altKey"
      | "isComposing"
      | "preventDefault"
      | "stopPropagation"
    >,
  ) {
    if (!event.ctrlKey || event.metaKey || event.altKey || event.isComposing)
      return;
    if (event.key === "+" || event.key === "=") set(index.value + 1);
    else if (event.key === "-") set(index.value - 1);
    else if (event.key === "0") set(normal);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  return {
    percent,
    factor: computed(() => percent.value / 100),
    canZoomIn: computed(() => index.value < steps.length - 1),
    canZoomOut: computed(() => index.value > 0),
    zoomIn: () => set(index.value + 1),
    zoomOut: () => set(index.value - 1),
    reset: () => set(normal),
    shortcut,
    restore,
    notice,
  };
});
