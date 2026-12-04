import type { AuthStatus, Credentials } from "@workspace/core/contracts";
import { defineStore } from "pinia";
import { computed, onScopeDispose, ref } from "vue";
import { useApiClient } from "../api/injection";

export const providerNames = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  azure: "Azure",
} satisfies Record<NonNullable<AuthStatus["provider"]>, string>;

export const useSession = defineStore("session", () => {
  const api = useApiClient();
  const status = ref<AuthStatus | null>(null);
  const connected = computed(
    () =>
      !!status.value &&
      status.value.mode !== "signed-out" &&
      !status.value.needsReconnect,
  );
  const progress = ref("");
  const busy = computed(() => !!progress.value);
  const reviewModel = ref<string>();
  const error = ref("");
  const statusError = ref("");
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
            const confirmed = await update("Finishing GitHub sign-in…", () =>
              api.status(),
            );
            if (confirmed && reconnect && status.value?.mode === "github") {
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

  async function update(
    message: string,
    action: () => Promise<AuthStatus>,
    feedback = error,
  ): Promise<boolean> {
    if (busy.value) return false;
    progress.value = message;
    feedback.value = "";
    try {
      status.value = await action();
      statusError.value = "";
      return true;
    } catch (cause) {
      feedback.value =
        cause instanceof Error ? cause.message : "Request failed.";
      return false;
    } finally {
      progress.value = "";
    }
  }

  // Returning to setup can request a refresh while a device code is pending.
  // Leave the account check to approval so it can't lose the busy guard.
  const refresh = async () =>
    !githubPending.value &&
    update("Checking account connection…", () => api.status(), statusError);
  const cancelGitHubSignIn = () =>
    update("Cancelling GitHub sign-in…", async () => {
      stopGitHub();
      await api.cancelGitHubSignIn();
      return api.status();
    });
  const signIn = (credentials: Credentials) =>
    update("Connecting to your model provider…", async () => {
      stopGitHub();
      await api.signIn(credentials);
      reviewModel.value = undefined;
      return api.status();
    });
  const signOut = () =>
    update("Signing out…", async () => {
      stopGitHub();
      await api.signOut();
      reviewModel.value = undefined;
      githubReconnects.value = 0;
      return { mode: "signed-out" };
    });

  return {
    status,
    connected,
    busy,
    progress,
    error,
    statusError,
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
