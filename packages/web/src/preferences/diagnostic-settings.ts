import type {
  DesktopBridge,
  DiagnosticSettings,
} from "@workspace/core/contracts";
import { computed, ref } from "vue";
import { webActivity } from "../api/activity";
import { useWorkspaceProfile } from "./workspace-profile";

export async function loadDesktopDiagnostics(bridge: DesktopBridge) {
  const settings = await bridge.getDiagnostics();
  webActivity.setSink(
    settings.enabled && !settings.unavailable
      ? bridge.recordActivity
      : undefined,
  );
  return settings;
}

export function useDiagnosticSettings() {
  const desktop = window.desktopApi;
  const profile = useWorkspaceProfile();
  const saved = ref<DiagnosticSettings>();
  const enabled = ref(false);
  const directory = ref("");
  const retryFolder = ref(false);
  const error = ref("");
  let generation = 0;
  const changed = computed(
    () =>
      !!saved.value &&
      (enabled.value !== saved.value.enabled ||
        (enabled.value &&
          (retryFolder.value || directory.value !== saved.value.directory))),
  );
  async function reset() {
    const current = ++generation;
    saved.value = undefined;
    enabled.value = false;
    directory.value = "";
    retryFolder.value = false;
    error.value = "";
    try {
      const state: DiagnosticSettings = desktop
        ? await loadDesktopDiagnostics(desktop)
        : { enabled: await profile.refreshDiagnosticLogging(), directory: "" };
      if (current !== generation) return;
      saved.value = state;
      enabled.value = state.enabled;
      directory.value = state.directory;
      if (state.unavailable)
        error.value =
          "Logging stopped. Choose a writable folder with room for new logs, archive old log sessions, or turn logging off.";
    } catch {
      if (current === generation)
        error.value =
          "Could not read diagnostic settings. Reopen Preferences to try again.";
    }
  }
  async function browse() {
    const current = generation;
    const finish = webActivity("chooseDiagnosticFolder");
    try {
      const name = await desktop?.chooseDiagnosticFolder();
      if (name && current === generation) {
        retryFolder.value = saved.value?.unavailable === true;
        directory.value = name;
        error.value = "";
      }
      finish(name ? "completed" : "cancelled");
    } catch (cause) {
      finish("failed", undefined, cause);
      if (current === generation)
        error.value = "Could not choose that folder. Try Browse again.";
    }
  }
  async function save() {
    if (!changed.value) return true;
    try {
      if (desktop) {
        const state = await desktop.updateDiagnostics(
          enabled.value,
          directory.value,
        );
        webActivity.setSink(
          state.enabled && !state.unavailable
            ? desktop.recordActivity
            : undefined,
        );
        saved.value = state;
        if (state.unavailable) throw new Error("Cannot write diagnostics.");
      } else {
        await profile.update({ diagnosticLogging: enabled.value });
        saved.value = {
          enabled: profile.settings.diagnosticLogging,
          directory: "",
        };
      }
      retryFolder.value = false;
      return true;
    } catch {
      error.value = desktop
        ? "Could not save diagnostic settings. Choose a writable folder with room for new logs or archive old log sessions, then try again."
        : "Could not save diagnostic settings. Check the connection and try again.";
      return false;
    }
  }
  return { saved, enabled, directory, error, changed, reset, browse, save };
}
