import {
  createPullUrl,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { webActivity } from "../api/activity";
import type { BranchWorkspace } from "./branch-workspace";

export function useCreatePull(
  controller: BranchWorkspace,
  allowed: () => boolean | undefined,
) {
  const { repository, selected, comparison, generatePullDraft } = controller;
  const visible = computed(() => {
    const data = comparison.value;
    if (
      allowed() &&
      data &&
      data.branch === selected.value &&
      controller.review.value?.revision === data.revision &&
      (!controller.reviewing.value ||
        controller.progress.value?.overviewOnly) &&
      !controller.fileActivity.value?.phase &&
      !controller.restoring.value &&
      data.head !== data.mergeBase &&
      createPullUrl(repository, data.branch, data.defaultBranch)
    )
      return data;
  });
  const eligible = computed(() =>
    controller.reviewing.value ? undefined : visible.value,
  );
  const pending = shallowRef<AbortController>();
  const error = ref("");
  function reset() {
    pending.value?.abort();
    pending.value = undefined;
    error.value = "";
  }
  watch(() => eligible.value?.revision, reset, { flush: "sync" });
  onScopeDispose(reset);

  async function create() {
    const data = eligible.value;
    if (!data || pending.value) return;
    error.value = "";
    // Browsers only allow a new tab during the click. Desktop opens the
    // validated provider URL directly in the system browser after inference.
    const tab = window.desktopApi ? null : window.open("", "_blank");
    if (!window.desktopApi && !tab) {
      error.value = "Allow pop-ups for Hodges and try again.";
      return;
    }
    const request = new AbortController();
    pending.value = request;
    if (tab) {
      tab.opener = null;
      tab.document.body.textContent = "Generating title and description…";
      request.signal.addEventListener("abort", () => tab.close(), {
        once: true,
      });
    }
    try {
      const { title, bullets } = await generatePullDraft(data, request.signal);
      if (request.signal.aborted || tab?.closed) return;
      const url = createPullUrl(
        repository,
        data.branch,
        data.defaultBranch,
        title,
        bullets,
      );
      if (!url) throw new Error("Invalid branch comparison.");
      if (tab) {
        const link = tab.document.createElement("a");
        link.href = url;
        link.rel = "noreferrer";
        link.click();
        webActivity("handOffLink")("completed");
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch (cause) {
      if (request.signal.aborted) return;
      tab?.close();
      error.value =
        cause instanceof StaleFileDiffError
          ? "Refresh the branch and check that its overview is current before trying again."
          : "Could not prepare the title and description. Try again.";
    } finally {
      if (pending.value === request) pending.value = undefined;
    }
  }
  return {
    visible,
    eligible,
    busy: computed(() => !!pending.value),
    error,
    create,
  };
}
