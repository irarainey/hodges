import type { AuthStatus, Credentials } from "@workspace/core/contracts";
import { defineStore } from "pinia";
import { ref } from "vue";
import { useApiClient } from "../api/injection";

export const useSession = defineStore("session", () => {
  const api = useApiClient();
  const status = ref<AuthStatus | null>(null);
  const busy = ref(false);
  const reviewModel = ref<string>();
  const error = ref("");

  async function update(action: () => Promise<AuthStatus>): Promise<boolean> {
    if (busy.value) return false;
    busy.value = true;
    error.value = "";
    try {
      status.value = await action();
      return true;
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : "Request failed.";
      return false;
    } finally {
      busy.value = false;
    }
  }

  const refresh = () => update(() => api.status());
  const signIn = (credentials: Credentials) =>
    update(async () => {
      await api.signIn(credentials);
      reviewModel.value = undefined;
      return api.status();
    });
  const signOut = () =>
    update(async () => {
      await api.signOut();
      reviewModel.value = undefined;
      return { mode: "signed-out" };
    });

  return { status, busy, error, reviewModel, refresh, signIn, signOut };
});
