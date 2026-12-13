import { expect, it, onTestFinished } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import { useConversationNavigation } from "../../../src/review/chat/conversation-navigation";

it("opens the history file without replacing its archived thread, follows file navigation, and clears chat on a branch switch", async () => {
  const branch = ref("topic");
  const tab = ref("overview");
  const selectedFile = ref<string>();
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const chat = scope.run(() =>
    useConversationNavigation(
      () => branch.value,
      tab,
      selectedFile,
      () => [{ path: "one.ts" }, { path: "two.ts" }],
      (path) => (path === "two.ts" ? "current-two" : "current-one"),
      ref(),
    ),
  );
  expect.assert(chat);
  const archived = {
    id: "archive",
    filePath: "one.ts",
    label: "File: one.ts",
    archived: true as const,
    updatedAt: 1,
  };
  chat.openHistory(archived);
  await nextTick();
  expect(tab.value).toBe("files");
  expect(selectedFile.value).toBe("one.ts");
  expect(chat.target.value).toEqual({ id: "archive" });
  selectedFile.value = "two.ts";
  expect(chat.target.value).toEqual({
    file: "two.ts",
    reviewId: "current-two",
  });
  chat.openHistory({ ...archived, id: "removed", filePath: "removed.ts" });
  expect(selectedFile.value).toBeUndefined();
  expect(chat.target.value).toEqual({ id: "removed" });
  branch.value = "another";
  expect(chat.target.value).toBeUndefined();
});
