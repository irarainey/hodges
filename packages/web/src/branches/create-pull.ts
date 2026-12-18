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
  const { repository, selected, comparison, generatePullTitle } = controller;
  const eligible = computed(() => {
    const data = comparison.value;
    if (
      allowed() &&
      data &&
      data.branch === selected.value &&
      controller.review.value?.revision === data.revision &&
      !controller.reviewing.value &&
      !controller.fileActivity.value?.phase &&
      !controller.restoring.value &&
      data.head !== data.mergeBase &&
      createPullUrl(repository, data.branch, data.defaultBranch)
    )
      return data;
  });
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
      tab.document.body.textContent = "Generating title…";
      request.signal.addEventListener("abort", () => tab.close(), {
        once: true,
      });
    }
    try {
      const title = await generatePullTitle(data, request.signal);
      if (request.signal.aborted || tab?.closed) return;
      const url = createPullUrl(
        repository,
        data.branch,
        data.defaultBranch,
        title,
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
          ? "The branch comparison changed. Refresh and try again."
          : "Could not prepare the request title. Try again.";
    } finally {
      if (pending.value === request) pending.value = undefined;
    }
  }
  return { eligible, busy: computed(() => !!pending.value), error, create };
}
