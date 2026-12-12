import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { HttpApiClient } from "../../../src/api/http";
import { apiKey } from "../../../src/api/injection";
import type { ChatTarget } from "../../../src/review/chat/chat-target";
import { fileConversationTitles } from "../../../src/review/chat/file-conversation-titles";
import ReviewChatPanel from "../../../src/review/chat/ReviewChatPanel.vue";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

it("opens the list without following the last file thread, but still opens an explicitly chosen thread", async () => {
  const api = new HttpApiClient(vi.fn());
  const id = "a".repeat(64);
  const thread = {
    id,
    label: "File: label.ts",
    filePath: "label.ts",
    updatedAt: 1,
    turns: [],
    reviewSummary: "Saved review.",
  };
  const chat = vi
    .spyOn(api, "reviewChat")
    .mockImplementation(async (_repo, _number, request) =>
      request.action === "list"
        ? { lastId: id, threads: [thread] }
        : { thread },
    );
  const repository = "https://github.com/example/repo";
  const titles = fileConversationTitles(api, repository);
  async function show(target: ChatTarget) {
    const app = createSSRApp(() =>
      h(ReviewChatPanel, {
        repository,
        pullNumber: 7,
        currentIds: new Set([id]),
        titles,
        target,
      }),
    )
      .provide(apiKey, api)
      .use(createPinia());
    await renderToString(app);
  }
  await show({});
  await show({ id });
  expect(chat.mock.calls.map((call) => call[2])).toEqual([
    { action: "list" },
    { action: "read", id },
  ]);
});
