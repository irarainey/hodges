import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { PullComment } from "@workspace/core/contracts";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Component } from "vue";

const require = createRequire(import.meta.url);
const { createSSRApp, h }: typeof import("vue") = require("vue");
const { renderToString }: typeof import("vue/server-renderer") =
  require("vue/server-renderer");
let server: ViteDevServer | undefined;
let UserComments: Component;
let providePullImages: typeof import("../../src/content/pull-image-context").providePullImages;

beforeAll(async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  server = await createServer({
    root,
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    server: { middlewareMode: true, watch: null, hmr: false },
    logLevel: "error",
  });
  ({ default: UserComments } = await server.ssrLoadModule(
    "/src/diff/UserComments.vue",
  ));
  ({ providePullImages } = await server.ssrLoadModule(
    "/src/content/pull-image-context.ts",
  ));
});
afterAll(async () => server?.close());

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
