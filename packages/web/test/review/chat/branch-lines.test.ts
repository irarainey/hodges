import { createPinia } from "pinia";
import { expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { HttpApiClient } from "../../../src/api/http";
import { apiKey } from "../../../src/api/injection";
import { lineDiscussion } from "../../../src/diff/line-discussion";
import { fileConversationTitles } from "../../../src/review/chat/file-conversation-titles";
import ReviewChatPanel from "../../../src/review/chat/ReviewChatPanel.vue";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

it.each(["before", "after", "unified"] as const)(
  "asks about the pinned %s range on the branch, not its PR",
  async (side) => {
    const api = new HttpApiClient(vi.fn());
    const repository = "https://github.com/example/repo";
    const branch = "feature/line-chat";
    const revision = "a".repeat(64),
      fingerprint = "b".repeat(64),
      id = "c".repeat(64);
    const path = "src/file.ts";
    const change = {
      path,
      status: "modified",
      patch: "@@ -11,2 +21,2 @@\n-old\n+new\n tail",
      kind: "patch" as const,
      fingerprint,
      partial: false,
    };
    const select = lineDiscussion(change, revision, true);
    expect.assert(select);
    const location =
      side === "before"
        ? { side, start: 11, end: 12 }
        : { side: "after" as const, start: 21, end: 22 };
    const lines = select(
      location,
      side === "unified" ? { first: 1, last: 3 } : undefined,
    );
    const thread = {
      id,
      label: "Selected lines",
      lineRevision: revision,
      filePath: path,
      updatedAt: 1,
      reviewSummary: "Selected changes.",
      turns: [],
    };
    const chat = vi
      .spyOn(api, "reviewChat")
      .mockImplementation(async (_repo, _subject, op) => ({
        thread:
          op.action === "ask"
            ? {
                ...thread,
                turns: [{ question: op.question, answer: "Explanation." }],
              }
            : thread,
      }));
    await renderToString(
      createSSRApp(() =>
        h(ReviewChatPanel, {
          repository,
          subject: branch,
          revision,
          currentIds: new Set<string>(),
          titles: fileConversationTitles(api, repository),
          target: { lines },
        }),
      )
        .provide(apiKey, api)
        .use(createPinia()),
    );
    await vi.waitFor(() => expect(chat).toHaveBeenCalledTimes(2));
    expect(
      chat.mock.calls.map(([url, subject, op]) => [url, subject, op]),
    ).toEqual([
      [
        repository,
        branch,
        {
          action: "lines",
          selection: {
            path,
            fingerprint,
            revision,
            ...(side === "unified" ? { side, start: 1, end: 3 } : location),
          },
          model: undefined,
        },
      ],
      [
        repository,
        branch,
        {
          action: "ask",
          id,
          expectedTurns: 0,
          expectedUpdatedAt: 1,
          question: expect.stringContaining("Explain these lines"),
        },
      ],
    ]);
  },
);
