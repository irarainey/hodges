import { expect, it, onTestFinished, vi } from "vitest";
import { computed, createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import MarkdownText, { reviewReferences } from "../../src/content/MarkdownText";

function render(text: string, reflow: boolean | "all" = false) {
  return renderToString(h(MarkdownText, { text, reflow }));
}

it("preserves plain descriptions, including spacing and line breaks", async () => {
  expect(await render("One  line.\nAnother line.")).toBe(
    '<p class="markdown-text">One  line.\nAnother line.</p>',
  );
});

it("links PRs and commit references in prose without rewriting code, existing links or ambiguous IDs", async () => {
  const repository = "https://github.com/example/project";
  const hash = "abcdef01".repeat(5);
  const app = createSSRApp(() =>
    h(MarkdownText, {
      text: [
        "See #12, PR #7 and `abcdef01`. Not #9, other/repo#12 or abcdef0.",
        "[#12](https://example.org) and `git show abcdef01`.",
        "```txt\nPR #7\n```",
      ].join("\n\n"),
    }),
  );
  app.provide(
    reviewReferences,
    computed(() => ({
      repository,
      pulls: new Set([12]),
      commits: new Set([hash, "abcdef02".repeat(5)]),
    })),
  );
  const html = await renderToString(app);
  expect(html.match(/<a /g)).toHaveLength(4);
  for (const path of ["pull/12", "pull/7", `commit/${hash}`])
    expect(html).toContain(`href="${repository}/${path}"`);
  expect(html).toContain('rel="noopener noreferrer">#12</a>');
  expect(html).toContain("<code>git show abcdef01</code>");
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

it("renders related changes inside their feature's list item", async () => {
  const html = await render(
    "- Installer maintenance.\n  - Repair restores files.\n  - Removal preserves settings.\n- Preview comment images.",
    true,
  );
  expect(html).toContain(
    "<ul><li>Installer maintenance.<ul><li>Repair restores files.</li><li>Removal preserves settings.</li></ul></li><li>Preview comment images.</li></ul>",
  );
});

it("places contextual actions after the right prose or nested bullet, not inside formatting or untrusted HTML", async () => {
  const text =
    "Failed saves keep the draft.\nThe user can retry.\n\n- **Autosave** uses the same handler.\n  - <script>not executable</script>\n- An unrelated change.";
  const ranges: number[][] = [];
  const html = await renderToString(
    h(
      MarkdownText,
      { text, reflow: true },
      {
        afterBlock: ({ start, end }: { start: number; end: number }) => {
          ranges.push([start, end]);
          return start === 3 || start === 4
            ? h("button", `Inspect ${start}`)
            : [];
        },
      },
    ),
  );
  expect(ranges).toEqual([
    [0, 2],
    [3, 4],
    [4, 5],
    [5, 6],
  ]);
  expect(html).toMatch(
    /<strong>Autosave<\/strong> uses the same handler\.(?:<!--(?:[^-]|-(?!->))*-->)*<button>Inspect 3<\/button>(?:<!--(?:[^-]|-(?!->))*-->)*<ul>/,
  );
  expect(html).toMatch(
    /&lt;script&gt;not executable&lt;\/script&gt;(?:<!--(?:[^-]|-(?!->))*-->)*<button>Inspect 4<\/button>(?:<!--(?:[^-]|-(?!->))*-->)*<\/li>/,
  );
  expect(html).not.toContain("<script>");
  expect(html.match(/<button>/g)).toHaveLength(2);
});

it("reflows all commit prose breaks without joining paragraphs, list items or code lines", async () => {
  const html = await render(
    "Subject\n\nOne\nwrapped  \nsentence\\\nends here.\n\n- First\n- Second\n\n```\none\ntwo\n```",
    "all",
  );
  expect(html).toContain(
    "<p>Subject</p><p>One wrapped sentence ends here.</p>",
  );
  expect(html).toContain("<ul><li>First</li><li>Second</li></ul>");
  expect(html).toContain("<pre><code>one\ntwo\n</code></pre>");
});

it("links GitLab merge requests, not issue numbers or MRs from a different project", async () => {
  const repository = "https://gitlab.com/group/subgroup/project";
  const app = createSSRApp(() =>
    h(MarkdownText, {
      text: "See `!12`, MR !7 and merge request !8. Not #12, other/project!12 or !9.",
    }),
  );
  app.provide(
    reviewReferences,
    computed(() => ({
      repository,
      pulls: new Set([12]),
      commits: new Set<string>(),
    })),
  );
  const html = await renderToString(app);
  expect(html.match(/<a /g)).toHaveLength(3);
  for (const id of [12, 7, 8])
    expect(html).toContain(`href="${repository}/-/merge_requests/${id}"`);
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

it("keeps a canonical GitLab MR link active on desktop, but not a self-managed or credential-bearing URL", async () => {
  vi.stubGlobal("window", { desktopApi: {} });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const project = "https://gitlab.com/group/subgroup/project";
  const path = "/-/merge_requests/23";
  const html = await render(
    [
      `[Review](${project}${path})`,
      `[Self-managed](https://gitlab.example.org/group/project${path})`,
      `[Credential](https://private-token@gitlab.com/group/project${path})`,
    ].join("\n\n"),
  );
  expect(html.match(/<a /g)).toHaveLength(1);
  expect(html).toContain(`href="${project}${path}"`);
  expect(html).not.toContain("private-token");
});

it("offers previews only for description image tokens, outside any enclosing link", async () => {
  const text =
    '[![Diagram](docs/chart.png)](https://example.org/notes)\n\n<img width="600" alt="Screenshot" src="uploaded.png" loading="lazy">\n\n`![Example](literal.png)`';
  const html = await renderToString(
    h(
      MarkdownText,
      { text },
      {
        descriptionImage: ({ src, alt }: { src: string; alt: string }) =>
          h("button", `Preview ${alt}: ${src}`),
      },
    ),
  );
  expect(html).toMatch(
    />Diagram<\/a>.*?<button>Preview Diagram: docs\/chart\.png<\/button>/,
  );
  expect(html).toContain("<button>Preview Screenshot: uploaded.png</button>");
  expect(html).toContain("<code>![Example](literal.png)</code>");
  expect(html).not.toMatch(/<img|width=|loading=/);
  expect(await render(text)).not.toContain("<button");
});

it.each([
  "<!-- ai-pr-review:head=708d912c922624e0675c3ca99c4bc382787800be -->",
  "<!-- hidden\n\n![Hidden](secret.png)\n\n## Hidden heading\n-->",
  "<!-- hidden\n\n![Hidden](secret.png)",
])(
  "hides HTML metadata and images inside comment blocks: %s",
  async (hidden) => {
    const preview = vi.fn(({ alt }: { alt: string }) => h("button", alt));
    const html = await renderToString(
      h(
        MarkdownText,
        { text: `Visible text.\n\n${hidden}` },
        {
          descriptionImage: preview,
        },
      ),
    );
    expect(html).toContain("Visible text.");
    expect(html).not.toMatch(
      /ai-pr-review|708d912c|hidden|Hidden|secret\.png/i,
    );
    expect(preview).not.toHaveBeenCalled();
  },
);

it("hides inline comments without swallowing following text or literal code examples", async () => {
  const html = await renderToString(
    h(
      MarkdownText,
      {
        text: [
          "Before <!-- hidden ![Secret](secret.png) --> after.",
          "",
          "<!-- hidden\n\nmetadata --> Kept text.",
          "",
          "`<!-- inline example -->`",
          "",
          "```html",
          "<!-- fenced example -->",
          "```",
          "",
          "\\<!-- escaped example -->",
          "",
          "<script>literal HTML</script>",
        ].join("\n"),
      },
      { descriptionImage: () => h("button", "Unexpected image") },
    ),
  );
  expect(html).toContain("Before  after.");
  expect(html).toContain("Kept text.");
  expect(html).toContain("<code>&lt;!-- inline example --&gt;</code>");
  expect(html).toContain("<pre><code>&lt;!-- fenced example --&gt;");
  expect(html).toContain("&lt;!-- escaped example --&gt;");
  expect(html).toContain("&lt;script&gt;literal HTML&lt;/script&gt;");
  expect(html).not.toMatch(/hidden|metadata|secret\.png|Unexpected image/);
});
