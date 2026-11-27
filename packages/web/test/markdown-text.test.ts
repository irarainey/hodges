import { expect, it } from "vitest";
import { h } from "vue";
import { renderToString } from "vue/server-renderer";
import MarkdownText from "../src/components/MarkdownText";

function render(text: string, reflow = false) {
  return renderToString(h(MarkdownText, { text, reflow }));
}

it("preserves plain descriptions, including spacing and line breaks", async () => {
  expect(await render("One  line.\nAnother line.")).toBe(
    '<p class="markdown-text">One  line.\nAnother line.</p>',
  );
});

it("reflows review prose while preserving paragraphs and intentional Markdown breaks", async () => {
  expect(await render("Plain\nreview.\n\nNext paragraph.", true)).toContain(
    "<p>Plain review.</p><p>Next paragraph.</p>",
  );
  const html = await render(
    "One sentence\nacross two lines.\n\n**Check** the\nnew path.  \nThen retry.",
    true,
  );
  expect(html).toContain("<p>One sentence across two lines.</p>");
  expect(html).toContain(
    "<p><strong>Check</strong> the new path.<br>Then retry.</p>",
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
