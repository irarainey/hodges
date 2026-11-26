import { expect, it } from "vitest";
import { h } from "vue";
import { renderToString } from "vue/server-renderer";
import MarkdownText from "../src/components/MarkdownText";

function render(text: string) {
  return renderToString(h(MarkdownText, { text }));
}

it("preserves plain descriptions, including spacing and line breaks", async () => {
  expect(await render("One  line.\nAnother line.")).toBe(
    '<p class="markdown-text">One  line.\nAnother line.</p>',
  );
});

it("renders Markdown blocks and inline formatting without interpreting provider HTML", async () => {
  const html = await render(
    [
      "## Changes",
      "",
      "- **Important** [notes](https://example.org/notes)",
      "",
      "```html",
      "<b>example</b>",
      "```",
      "",
      "![Diagram](https://example.org/image.png) <em>literal HTML</em>",
      "[local](file:///unavailable)",
    ].join("\n"),
  );
  expect(html).toContain("<h2>Changes</h2>");
  expect(html).toContain("<ul><li><strong>Important</strong>");
  expect(html).toContain('href="https://example.org/notes"');
  expect(html).toContain("<pre><code>&lt;b&gt;example&lt;/b&gt;");
  expect(html).toContain("Diagram");
  expect(html).toContain("&lt;em&gt;literal HTML&lt;/em&gt;");
  expect(html).not.toContain("<img");
  expect(html).not.toContain('href="file:');
});
