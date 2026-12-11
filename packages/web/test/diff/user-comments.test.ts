import type { PullComment } from "@workspace/core/contracts";
import { expect, it } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { providePullImages } from "../../src/content/pull-image-context";
import UserComments from "../../src/diff/UserComments.vue";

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
