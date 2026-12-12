import { useMediaQuery } from "@vueuse/core";
import { appName } from "@workspace/core/contracts";
import {
  type PullSummary,
  parseRepository,
  type RepositoryInput,
} from "@workspace/core/repositories";
import { defineStore } from "pinia";
import { computed, ref, toRef } from "vue";
import { useSession } from "../account/session";
import { webActivity } from "../api/activity";
import { useApiClient } from "../api/injection";
import { useUiZoom } from "../app/ui-zoom";
import { useWorkspaceProfile } from "../preferences/workspace-profile";
import { requestTerms } from "../repository/provider-presentation";

export const queueWidth = { min: 21, max: 43, initial: 25 } as const;
export type RepositoryTarget = Required<
  Pick<RepositoryInput, "url" | "expectedAccess">
>;

function validQueueWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    value >= queueWidth.min &&
    value <= queueWidth.max
  );
}

// Repository grants never go in renderer preferences.
export const useWorkspace = defineStore("workspace", () => {
  const profile = useWorkspaceProfile();
  const session = useSession();
  const api = useApiClient();
  const widthKey = `${appName}.queueWidthPercent`;
  const layoutNotice = ref("");
  function readQueueWidth() {
    try {
      const raw = localStorage.getItem(widthKey);
      // Existing installations used the splitter's debounced autosave.
      const width: unknown =
        raw !== null
          ? Number(raw)
          : JSON.parse(
              localStorage.getItem(`reka:${appName}.review-workspace`) ??
                "null",
            )?.["review-detail,review-queue"]?.layout?.[0];
      if (width === undefined) return queueWidth.initial;
      if (validQueueWidth(width)) return width;
      layoutNotice.value =
        "The saved divider position is invalid. Drag the divider to set a new position.";
    } catch (error) {
      layoutNotice.value = "Could not read the saved divider position.";
      webActivity("restoreDivider")("failed", undefined, error);
      return queueWidth.initial;
    }
    webActivity("restoreDivider")("failed");
    return queueWidth.initial;
  }
  function saveQueueWidth(width: number) {
    try {
      localStorage.setItem(widthKey, String(width));
      layoutNotice.value = "";
    } catch (error) {
      const notice =
        "Could not save the divider position. Check your storage settings and drag the divider again.";
      if (layoutNotice.value !== notice)
        webActivity("saveDivider")("failed", undefined, error);
      layoutNotice.value = notice;
    }
  }
  const repositories = toRef(profile.settings, "repositories");
  const connectedRepositories = computed(() => {
    const granted = new Set(
      session.connected ? session.status?.connectedRepositories : [],
    );
    return repositories.value.filter((url) => granted.has(url));
  });
  const selectedRepository = computed(() => {
    const saved = profile.settings.selectedRepository;
    return saved && connectedRepositories.value.includes(saved)
      ? saved
      : connectedRepositories.value[0];
  });
  const repositoryNotice = ref("");
  async function selectRepository(url: string) {
    repositoryNotice.value = "";
    try {
      await profile.update({ selectedRepository: url });
    } catch (cause) {
      repositoryNotice.value =
        cause instanceof Error
          ? cause.message
          : "Could not save the selected repository.";
    }
  }
  const selectedPull = ref<PullSummary>();
  const clearingReviewData = ref(false);
  async function clearReviewData() {
    if (clearingReviewData.value)
      throw new Error("Local review data is already being cleared.");
    clearingReviewData.value = true;
    try {
      await api.clearReviewData();
    } finally {
      clearingReviewData.value = false;
    }
  }
  const zoom = useUiZoom();
  const narrow = useMediaQuery(() => `(max-width: ${760 * zoom.factor}px)`);
  const diffLayout = ref<"inline" | "split">();
  const queueCollapsed = ref(false);
  const mobileQueueVisible = ref(true);
  const queueVisible = computed({
    get: () =>
      narrow.value ? mobileQueueVisible.value : !queueCollapsed.value,
    set: (visible: boolean) => {
      if (narrow.value) mobileQueueVisible.value = visible;
      else queueCollapsed.value = !visible;
    },
  });
  function relatedRepositories(input: Pick<RepositoryInput, "url" | "auth">) {
    const repo = parseRepository(input.url);
    const connected = new Set(session.status?.connectedRepositories);
    const tokens = new Set(session.status?.tokenRepositories);
    if (input.auth === "github" && !repositories.value.includes(repo.url))
      return [];
    return repositories.value
      .filter((url) => {
        if (url === repo.url) return false;
        const other = parseRepository(url);
        if (other.provider !== repo.provider) return false;
        if (input.auth === "token")
          return !connected.has(url) || tokens.has(url);
        return (
          !connected.has(url) &&
          other.provider === "github" &&
          other.label.split("/")[0] === repo.label.split("/")[0]
        );
      })
      .map(
        (url): RepositoryTarget => ({
          url,
          expectedAccess: connected.has(url) ? "token" : "disconnected",
        }),
      );
  }
  async function connectRepository(
    input: RepositoryInput,
    alsoUpdate: readonly RepositoryTarget[] = [],
    signal?: AbortSignal,
  ) {
    const status = session.status;
    if (!status || !session.connected)
      throw new Error("Connect a model account first.");
    function checkSession() {
      if (session.status !== status || session.busy || !session.connected)
        throw new Error("The account changed. Check repository access again.");
    }
    const save = async (grant: RepositoryInput) => {
      checkSession();
      const url = await api.connectRepository(grant);
      checkSession();
      status.connectedRepositories = [
        ...new Set([...(status.connectedRepositories ?? []), url]),
      ];
      const tokens = new Set(status.tokenRepositories);
      if (grant.auth === "token") tokens.add(url);
      else tokens.delete(url);
      status.tokenRepositories = [...tokens];
      return url;
    };
    const updated: string[] = [];
    const failed: { url: string; message: string }[] = [];
    const eligible = relatedRepositories(input);
    const targets = input.auth === "github" ? eligible : alsoUpdate;
    const finish = targets.length
      ? webActivity(
          input.auth === "github"
            ? "reconnectGitHubRepositories"
            : "reuseRepositoryToken",
        )
      : undefined;
    try {
      const url = await save(input);
      updated.push(url);
      await profile.update({ repository: { action: "add", url } });
      for (const target of targets) {
        signal?.throwIfAborted();
        checkSession();
        // Don't add new targets or replace a connection that is no longer eligible.
        if (
          !repositories.value.includes(target.url) ||
          !eligible.some(
            ({ url, expectedAccess }) =>
              url === target.url && expectedAccess === target.expectedAccess,
          )
        ) {
          failed.push({
            url: target.url,
            message: "No longer eligible for this update.",
          });
          continue;
        }
        try {
          updated.push(await save({ ...input, ...target }));
        } catch (error) {
          checkSession();
          failed.push({
            url: target.url,
            message:
              error instanceof Error
                ? error.message
                : "Could not update repository access.",
          });
        }
      }
      finish?.(failed.length ? "failed" : "completed");
      return { updated, failed };
    } catch (error) {
      finish?.(signal?.aborted ? "cancelled" : "failed", undefined, error);
      throw error;
    }
  }
  function forget(url: string) {
    if (session.status?.tokenRepositories)
      session.status.tokenRepositories =
        session.status.tokenRepositories.filter((saved) => saved !== url);
    if (session.status?.connectedRepositories)
      session.status.connectedRepositories =
        session.status.connectedRepositories.filter((saved) => saved !== url);
    return profile.update({ repository: { action: "remove", url } });
  }
  function moveRepository(url: string, target: string) {
    return profile.update({ repository: { action: "move", url, target } });
  }
  return {
    repositories,
    connectedRepositories,
    selectedRepository,
    terms: computed(() => requestTerms(selectedRepository.value)),
    selectRepository,
    repositoryNotice,
    selectedPull,
    clearingReviewData,
    clearReviewData,
    narrow,
    diffLayout,
    queueCollapsed,
    queueVisible,
    mobileQueueVisible,
    connectRepository,
    relatedRepositories,
    moveRepository,
    forget,
    layoutNotice,
    readQueueWidth,
    saveQueueWidth,
  };
});
