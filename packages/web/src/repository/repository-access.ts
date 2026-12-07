import {
  parseRepository,
  RepositoryError,
  validateGrant,
} from "@workspace/core/repositories";
import { computed, ref, watch } from "vue";
import { webActivity } from "../app/interface-errors";

// Keep the draft token in this form only. Changing addresses must discard it
// even when both projects are on the same host.
export function useRepositoryAccess(
  initialUrl: string,
  githubSignIn: () => boolean,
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
  const canReuse = computed(() => service.value === "github" && githubSignIn());
  const needsToken = computed(
    () => !!service.value && (!canReuse.value || separateToken.value),
  );
  watch(
    [service, needsToken],
    ([provider], [previous]) => {
      token.value = "";
      if (provider !== previous) separateToken.value = false;
    },
    { flush: "sync" },
  );
  watch(
    url,
    () => {
      token.value = "";
    },
    { flush: "sync" },
  );

  function usesGitHubSignIn(saved: string) {
    return githubSignIn() && parseRepository(saved).provider === "github";
  }
  function selectSaved(saved: string, method: "github" | "token") {
    url.value = saved;
    token.value = "";
    separateToken.value = canReuse.value && method === "token";
  }
  function grant() {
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
    usesGitHubSignIn,
    selectSaved,
    grant,
    cancelUpdate,
    clearDraft,
  };
}
