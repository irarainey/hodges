import type {
  LineChatSelection,
  ReviewChatSummary,
} from "@workspace/core/contracts";
import { type Ref, ref, watch } from "vue";
import type { ChatTarget } from "./chat-target";

export function useConversationNavigation(
  subject: () => number | string | undefined,
  tab: Ref<string>,
  selectedFile: Ref<string | undefined>,
  files: () => readonly { path: string }[] | undefined,
  fileReviewId: (path: string) => string | undefined,
  detailPane: Ref<HTMLElement | undefined>,
) {
  const target = ref<ChatTarget>();
  let trigger: HTMLElement | null = null;
  function show(next: ChatTarget) {
    trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    target.value = next;
  }
  function clear() {
    target.value = undefined;
    trigger = null;
  }
  watch(subject, clear, { flush: "sync" });
  watch(
    selectedFile,
    (file) => {
      if (!target.value || tab.value !== "files") return;
      target.value = file ? { file, reviewId: fileReviewId(file) } : {};
      trigger = null;
    },
    { flush: "sync" },
  );
  watch(tab, (_, previous) => {
    if (previous === "files" && target.value) target.value = {};
  });
  return {
    target,
    open(id?: string, lines?: LineChatSelection) {
      show({ id, lines });
    },
    toggle() {
      if (target.value) clear();
      else show({});
    },
    openHistory(thread: ReviewChatSummary) {
      if (thread.filePath) {
        if (files()?.some((file) => file.path === thread.filePath)) {
          tab.value = "files";
          selectedFile.value = thread.filePath;
        } else selectedFile.value = undefined;
      }
      // Selecting a file usually follows its latest discussion. History selects an exact thread instead.
      target.value = { id: thread.id };
    },
    close() {
      const opener =
        trigger?.isConnected && trigger.getClientRects().length
          ? trigger
          : detailPane.value;
      clear();
      opener?.focus({ preventScroll: true });
    },
  };
}
