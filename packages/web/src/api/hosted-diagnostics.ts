import type { ActivityRecord } from "@workspace/core/activity-log";
import { ref, watch } from "vue";
import type { useWorkspaceProfile } from "../preferences/workspace-profile";
import { webActivity } from "./activity";

export const diagnosticDeliveryFailed = ref(false);

export function watchHostedDiagnostics(
  profile: ReturnType<typeof useWorkspaceProfile>,
  reportStartup: () => void,
) {
  let firstLoad = true;
  return watch(
    () => (profile.ready ? profile.settings.diagnosticLogging : undefined),
    (enabled, _, cleanup) => {
      cleanup(enableHostedDiagnostics(enabled === true));
      if (enabled !== undefined && firstLoad) {
        firstLoad = false;
        if (enabled) reportStartup();
      }
    },
    { immediate: true, flush: "sync" },
  );
}

// Use the host console rather than the browser console so Docker can stream UI
// and server events together. Never queue while off or replay a failed batch.
export function enableHostedDiagnostics(enabled: boolean) {
  diagnosticDeliveryFailed.value = false;
  if (!enabled) {
    webActivity.setSink();
    return () => {};
  }
  const abort = new AbortController();
  let pending: ActivityRecord[] = [];
  let sending = false;
  async function flush() {
    try {
      while (!abort.signal.aborted && pending.length) {
        const batch = pending;
        pending = [];
        const response = await fetch("/api/diagnostics/renderer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(batch),
          signal: abort.signal,
          redirect: "error",
        });
        if (!response.ok) throw new Error("Cannot deliver diagnostics.");
      }
    } catch {
      if (!abort.signal.aborted) {
        diagnosticDeliveryFailed.value = true;
        webActivity.setSink();
      }
    } finally {
      sending = false;
    }
  }
  webActivity.setSink((record) => {
    if (pending.length < 64) pending.push(record);
    else diagnosticDeliveryFailed.value = true;
    if (!sending) {
      sending = true;
      queueMicrotask(() => void flush());
    }
  });
  return () => {
    webActivity.setSink();
    abort.abort();
    pending = [];
  };
}
