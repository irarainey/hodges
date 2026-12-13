import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { HttpApiClient } from "../../../src/api/http";
import { apiKey } from "../../../src/api/injection";
import ConversationList from "../../../src/review/chat/ConversationList.vue";
import type { ChatTarget } from "../../../src/review/chat/chat-target";
import { conversationTitles } from "../../../src/review/chat/conversation-titles";
import ReviewChatPanel from "../../../src/review/chat/ReviewChatPanel.vue";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

it("offers deletion for both kinds of history row, but not for current chats", async () => {
  const prior = {
    id: "review",
    title: "Earlier topic",
    label: "Branch review",
    updatedAt: 1,
  };
  const archive = {
    ...prior,
    id: "archive",
    title: "Saved topic",
    archived: true as const,
  };
  const render = (current: boolean) =>
    renderToString(
      createSSRApp(() =>
        h(ConversationList, {
          repository: "https://github.com/example/repo",
          threads: current ? [prior] : [prior, archive],
          current,
        }),
      ),
    );
  const html = await render(false);
  const [linked, saved] = html.match(/<li\b[\s\S]*?<\/li>/g) ?? [];
  expect(linked).toContain("Earlier review");
  expect(linked).toContain('aria-label="Delete conversation: Earlier topic"');
  expect(saved).toContain(">Archived<");
  expect(saved).toContain('aria-label="Delete conversation: Saved topic"');
  expect(await render(true)).not.toContain("Delete conversation:");
});

it.each([
  { subject: 7, label: "PR review" },
  { subject: "feature/overview", label: "Branch review" },
])(
  "requests a background title when leaving an answered $label",
  async ({ subject, label }) => {
    const api = new HttpApiClient(vi.fn());
    const chat = vi
      .spyOn(api, "reviewChat")
      .mockResolvedValue({ namedId: "overview" });
    const repository = "https://github.com/example/repo";
    const titles = conversationTitles(api, repository);
    const overview = {
      id: "overview",
      label,
      updatedAt: 4,
      reviewSummary: "Saved overview.",
      turns: [],
    };
    titles.leave(subject, overview);
    expect(chat).not.toHaveBeenCalled();
    titles.leave(subject, {
      ...overview,
      turns: [{ question: "Why?", answer: "To preserve drafts." }],
    });
    expect(chat).toHaveBeenCalledWith(repository, subject, {
      action: "nameConversation",
      id: overview.id,
      expectedUpdatedAt: 4,
    });
    await vi.waitFor(() => expect(titles.saved.value).toEqual({ subject }));
  },
);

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
        request.action === "nameConversation"
          ? { namedId: request.id }
          : request.action === "list"
            ? { lastId: id, threads: [thread] }
            : { thread },
      );
    const repository = "https://github.com/example/repo";
    const titles = conversationTitles(api, repository);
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
      { action: "nameConversation", id, expectedUpdatedAt: thread.updatedAt },
    ]);
  },
);
