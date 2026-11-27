import type { AuthStatus, Credentials } from "@workspace/core/contracts";
import { defineStore } from "pinia";
import { onScopeDispose, ref } from "vue";
import { useApiClient } from "../api/injection";

export const providerNames = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  azure: "Azure",
} satisfies Record<NonNullable<AuthStatus["provider"]>, string>;

export const useSession = defineStore("session", () => {
  const api = useApiClient();
  const status = ref<AuthStatus | null>(null);
  const busy = ref(false);
  const reviewModel = ref<string>();
  const error = ref("");
  const githubPending = ref(false);
  const githubReconnects = ref(0);
  const githubCode = ref<{ userCode: string; expiresAt: number }>();
  let attempt = 0;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;

  function stopGitHub() {
    attempt++;
    clearTimeout(poll);
    clearTimeout(expiry);
    githubCode.value = undefined;
    githubPending.value = false;
  }
  onScopeDispose(stopGitHub);

  function currentGitHubCode() {
    if (githubCode.value && Date.now() >= githubCode.value.expiresAt) {
      githubCode.value = undefined;
      githubPending.value = false;
      error.value = "This GitHub code has expired. Sign in for a new code.";
    }
    return githubCode.value?.userCode;
  }

  async function startGitHubSignIn(replace = false) {
    if (busy.value || (githubPending.value && !(replace && githubCode.value)))
      return;
    stopGitHub();
    const current = attempt;
    const started = Date.now();
    error.value = "";
    githubPending.value = true;
    function fail(cause: unknown) {
      if (current !== attempt) return;
      stopGitHub();
      error.value =
        cause instanceof Error ? cause.message : "GitHub sign-in failed.";
    }
    try {
      const challenge = await api.startGitHubSignIn();
      if (current !== attempt) return;
      // The host and browser clocks may differ. Start the TTL at request time.
      const expiresAt = started + challenge.expiresInSeconds * 1000;
      githubCode.value = { userCode: challenge.userCode, expiresAt };
      if (!currentGitHubCode()) return;
      expiry = setTimeout(currentGitHubCode, expiresAt - Date.now());
      const delay = challenge.intervalSeconds * 1000;
      async function check() {
        try {
          const approved = await api.checkGitHubSignIn();
          if (current !== attempt) return;
          if (approved) {
            const reconnect = status.value?.mode === "github";
            stopGitHub();
            await refresh();
            if (reconnect) {
              reviewModel.value = undefined;
              githubReconnects.value++;
            }
          } else if (currentGitHubCode()) {
            poll = setTimeout(check, delay);
          }
        } catch (cause) {
          fail(cause);
        }
      }
      poll = setTimeout(check, delay);
    } catch (cause) {
      fail(cause);
    }
  }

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
  const cancelGitHubSignIn = () =>
    update(async () => {
      stopGitHub();
      await api.cancelGitHubSignIn();
      return api.status();
    });
  const signIn = (credentials: Credentials) =>
    update(async () => {
      stopGitHub();
      await api.signIn(credentials);
      reviewModel.value = undefined;
      return api.status();
    });
  const signOut = () =>
    update(async () => {
      stopGitHub();
      await api.signOut();
      reviewModel.value = undefined;
      githubReconnects.value = 0;
      return { mode: "signed-out" };
    });

  return {
    status,
    busy,
    error,
    reviewModel,
    refresh,
    signIn,
    signOut,
    githubPending,
    githubReconnects,
    githubCode,
    currentGitHubCode,
    startGitHubSignIn,
    cancelGitHubSignIn,
  };
});
