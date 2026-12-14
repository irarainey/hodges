import { appName } from "@workspace/core/contracts";
import { defineStore } from "pinia";
import { ref } from "vue";
import { webActivity } from "../api/activity";

const storageKey = `${appName}.sidebarLists`;

export const useSidebarLists = defineStore("sidebar-lists", () => {
  const visible = ref({ branches: true, requests: true });
  const notice = ref("");

  function restore() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return;
      const saved = JSON.parse(raw);
      if (
        typeof saved?.branches !== "boolean" ||
        typeof saved?.requests !== "boolean"
      ) {
        notice.value =
          "The saved sidebar settings are invalid. Both lists are shown.";
        return;
      }
      visible.value = { branches: saved.branches, requests: saved.requests };
    } catch {
      notice.value =
        "Could not read the sidebar settings. Both lists are shown.";
    }
  }

  function toggle(list: "branches" | "requests") {
    visible.value[list] = !visible.value[list];
    const finish = webActivity("saveSidebarLists");
    try {
      localStorage.setItem(storageKey, JSON.stringify(visible.value));
      notice.value = "";
      finish("completed");
    } catch (error) {
      notice.value =
        "The sidebar changed, but the setting could not be saved on this device.";
      finish("failed", undefined, error);
    }
  }

  return { visible, notice, restore, toggle };
});
