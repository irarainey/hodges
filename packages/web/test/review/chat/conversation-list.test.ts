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

it.each([7, "7", "feature/file-chat"])(
  "lists, opens, resumes, and names file conversations for subject %s",
  async (subject) => {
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
        request.action === "nameFile"
          ? { namedId: request.id }
          : request.action === "list"
            ? { lastId: id, threads: [thread] }
            : { thread },
      );
    const repository = "https://github.com/example/repo";
    const titles = fileConversationTitles(api, repository);
    async function show(target: ChatTarget) {
      const app = createSSRApp(() =>
        h(ReviewChatPanel, {
          repository,
          subject,
          revision: "comparison",
          currentIds: new Set([id]),
          titles,
          target,
        }),
      )
        .provide(apiKey, api)
        .use(createPinia());
      return renderToString(app);
    }
    const html = await show({});
    if (typeof subject === "string") {
      expect(html).toContain(`title="${subject}"`);
      expect(html).not.toMatch(/Pull request|\/pull\/|\/commit\//);
    }
    await show({ id });
    await show({ file: thread.filePath, reviewId: id });
    titles.leave(subject, {
      ...thread,
      turns: [{ question: "Why?", answer: "A change." }],
    });
    await vi.waitFor(() => expect(titles.saved.value).toEqual({ subject }));
    expect(chat.mock.calls.every(([, target]) => target === subject)).toBe(
      true,
    );
    expect(chat.mock.calls.map((call) => call[2])).toEqual([
      { action: "list" },
      { action: "read", id },
      {
        action: "resume",
        file: thread.filePath,
        ids: [id],
        revision: "comparison",
      },
      { action: "nameFile", id, expectedUpdatedAt: thread.updatedAt },
    ]);
  },
);
