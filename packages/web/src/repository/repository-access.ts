import type { AuthStatus } from "@workspace/core/contracts";
import {
  parseRepository,
  RepositoryError,
  type RepositoryInput,
  sameRepositoryOwner,
  validateGrant,
} from "@workspace/core/repositories";
import { computed, ref, watch } from "vue";
import { webActivity } from "../app/interface-errors";

// Keep the draft token in this form only. Changing addresses must discard it
// even when both projects are on the same host.
export function useRepositoryAccess(
  initialUrl: string,
  status: () => AuthStatus | null,
) {
  const url = ref(initialUrl);
  const token = ref("");
  const separateToken = ref(false);
  const address = computed(() => {
    try {
      return { repo: parseRepository(url.value) };
    } catch (cause) {
      if (!(cause instanceof RepositoryError)) throw cause;
      return { error: cause.message };
    }
  });
  const service = computed(() => address.value.repo?.provider);
  const canReuse = computed(
    () => service.value === "github" && status()?.mode === "github",
  );
  const tokenSource = computed(() => {
    const repo = address.value.repo;
    const account = status();
    if (
      !repo ||
      !account ||
      account.mode === "signed-out" ||
      account.needsReconnect ||
      account.connectedRepositories?.includes(repo.url)
    )
      return;
    return account.tokenRepositories
      ?.slice()
      .reverse()
      .find((source) => sameRepositoryOwner(repo, parseRepository(source)));
  });
  const needsToken = computed(
    () => !!service.value && (!canReuse.value || separateToken.value),
  );
  const savedTokenFrom = computed(() =>
    needsToken.value && !token.value ? tokenSource.value : undefined,
  );
  watch(
    [url, canReuse, tokenSource],
    () => {
      separateToken.value = canReuse.value && !!tokenSource.value;
    },
    { immediate: true, flush: "sync" },
  );
  watch(
    [url, needsToken],
    () => {
      token.value = "";
    },
    { flush: "sync" },
  );

  function usesGitHubSignIn(saved: string) {
    return (
      status()?.mode === "github" &&
      parseRepository(saved).provider === "github"
    );
  }
  function selectSaved(saved: string, method: "github" | "token") {
    url.value = saved;
    token.value = "";
    separateToken.value = canReuse.value && method === "token";
  }
  function grant(): RepositoryInput {
    if (savedTokenFrom.value && address.value.repo)
      return {
        url: address.value.repo.url,
        auth: "token",
        tokenFrom: savedTokenFrom.value,
        expectedAccess: "disconnected",
      };
    return validateGrant(
      needsToken.value
        ? { url: url.value, auth: "token", token: token.value }
        : { url: url.value, auth: "github" },
    );
  }
  function clearDraft() {
    token.value = "";
    separateToken.value = false;
    url.value = "";
  }
  function cancelUpdate() {
    clearDraft();
    webActivity("cancelRepositoryUpdate")("completed");
  }
  return {
    url,
    token,
    separateToken,
    address,
    service,
    canReuse,
    needsToken,
    savedTokenFrom,
    usesGitHubSignIn,
    selectSaved,
    grant,
    cancelUpdate,
    clearDraft,
  };
}
