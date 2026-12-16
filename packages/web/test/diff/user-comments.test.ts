import type { FileComment, PullComment } from "@workspace/core/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { computed, createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { apiKey } from "../../src/api/injection";
import { providePullImages } from "../../src/content/pull-image-context";
import * as provider from "../../src/diff/provider-comments";
import UserComments from "../../src/diff/UserComments.vue";
import ChangedFiles from "../../src/review/files/ChangedFiles.vue";
import { useWorkspace } from "../../src/workspace/workspace";
import { launch } from "../workspace/fixture";

vi.mock("/favicon-32x32.png", () => ({ default: "favicon-32x32.png" }));

it("keeps the comment count, places a line thread in context and collapses other comments after the diff", async () => {
  const { api, pinia } = launch();
  useWorkspace(pinia).diffLayout = "inline";
  const repository = "https://dev.azure.com/org/project/_git/tool";
  const path = "/file.ts";
  const file = { path, status: "edit" };
  const resolved = { path: "/resolved.ts", status: "edit" };
  const files = [file, resolved];
  const common = { path, author: "Reader", createdAt: "2026-12-10T12:00:00Z" };
  const comments: FileComment[] = [
    {
      ...common,
      id: "1",
      side: "new",
      line: 9,
      earlierVersion: true,
      body: "Inline reply",
    },
    {
      ...common,
      id: "2",
      status: "open",
      unplaced: true,
      body: "Unplaced reply",
    },
    { ...common, id: "3", body: "Whole file" },
    { ...common, id: "4", side: "old", line: 73, body: "Outside reply" },
    {
      ...common,
      id: "5",
      path: resolved.path,
      status: "resolved",
      body: "Done",
    },
  ];
  const read = provider.useProviderComments;
  const spy = vi
    .spyOn(provider, "useProviderComments")
    .mockImplementation(() => ({
      ...read(
        api,
        () => undefined,
        () => undefined,
        () => undefined,
        () => files,
      ),
      byFile: computed(() => provider.commentsByFile(files, comments, true)),
    }));
  onTestFinished(() => spy.mockRestore());
  const app = createSSRApp({
    setup() {
      providePullImages(repository, () => 7);
      return () =>
        h(ChangedFiles, {
          repository,
          pullUrl: `${repository}/pullrequest/7`,
          revision: "current",
          selected: path,
          files,
          rankedGroups: [
            { label: "Code", ranked: files.map((file) => ({ file })) },
          ],
          riskFilter: "all",
          collapsedGroups: [],
          reviews: {
            previews: new Map([
              [
                path,
                {
                  ...file,
                  kind: "patch" as const,
                  partial: false,
                  revision: "current",
                  patch: "@@ -8,3 +8,3 @@\n start\n-before\n+after\n end",
                },
              ],
            ]),
            stateFor: vi.fn(),
            visibleFile: vi.fn(),
            review: vi.fn(),
            cancel: vi.fn(),
          },
        });
    },
  })
    .use(pinia)
    .provide(apiKey, api);
  const html = await renderToString(app);
  expect(html).toMatch(
    /User comments on \/file\.ts \(includes open comments\)">\s*<svg[^>]*text-amber-800[^>]*>.*?<\/svg>\s*4</s,
  );
  expect(html).toMatch(
    /User comments on \/resolved\.ts">\s*<svg(?![^>]*text-amber)[^>]*>/,
  );
  expect(html).toMatch(
    /<code>\+after<\/code>.*After line 9.*On an earlier version of this line.*Inline reply.*<code> end<\/code>/s,
  );
  expect(html).toMatch(
    /<code> end<\/code>.*<details(?![^>]*\bopen\b)[^>]*><summary>User comments outside this excerpt \(1\).*Outside reply/s,
  );
  expect(html).toMatch(
    /<code> end<\/code>.*<details(?![^>]*\bopen\b)[^>]*><summary>Other user comments on this file \(2\).*Unplaced reply.*Whole file/s,
  );
});

it("distinguishes threads without a confirmed position from whole-file comments", async () => {
  const file = {
    path: "/file.ts",
    author: "Reviewer",
    createdAt: "2026-12-10T12:00:00Z",
    body: "Check this",
  };
  const app = createSSRApp({
    setup() {
      providePullImages(
        "https://dev.azure.com/org/project/_git/tool",
        () => undefined,
      );
      return () =>
        h(UserComments, {
          comments: [
            { ...file, id: "1", unplaced: true, status: "open" },
            { ...file, id: "2", status: "closed" },
            {
              ...file,
              id: "3",
              status: "resolved",
              unplaced: true,
              reported: { side: "new", line: 45, iteration: 2 },
            },
          ],
        });
    },
  });
  const html = await renderToString(app);
  expect(html.match(/No confirmed location in this diff/g)).toHaveLength(1);
  const pills = html.matchAll(
    /<span[^>]*data-slot="badge"[^>]*>(?:<!--\[-->)*([^<]+)(?:<!--\]-->)*<\/span>/g,
  );
  expect(Array.from(pills, ([, text]) => text.trim())).toEqual([
    "Open",
    "Closed",
    "Resolved",
  ]);
  expect(html).toContain("Whole file");
  expect(html).toMatch(
    /Reported on After line 45.*in iteration 2.*Not confirmed in this diff/,
  );
});

it.each(["", "<!-- ai-pr-review:hidden-metadata -->", "![Diagram](chart.png)"])(
  "wraps comment Markdown naturally when it contains %s",
  async (markup) => {
    const comment: PullComment = {
      id: "1",
      author: "Reader",
      createdAt: "2026-12-10T12:00:00Z",
      body: [
        "One sentence",
        "wrapped in the source.",
        "",
        "Next paragraph.  ",
        "Explicit break.",
        "",
        "- First item",
        "- Second item",
        "",
        "```text",
        "first code line",
        "second code line",
        "```",
        "",
        markup,
      ].join("\n"),
    };
    const app = createSSRApp({
      setup() {
        providePullImages(
          "https://github.com/example/project",
          () => undefined,
        );
        return () => h(UserComments, { comments: [comment] });
      },
    });
    const html = await renderToString(app);
    expect(html).toContain("<p>One sentence wrapped in the source.</p>");
    expect(html).toContain("<p>Next paragraph.<br>Explicit break.</p>");
    expect(html).toContain("<li>First item</li><li>Second item</li>");
    expect(html).toContain(
      "<pre><code>first code line\nsecond code line\n</code></pre>",
    );
    expect(html).not.toContain("hidden-metadata");
  },
);
