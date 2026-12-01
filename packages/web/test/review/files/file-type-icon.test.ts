import { expect, it } from "vitest";
import { h } from "vue";
import { renderToString } from "vue/server-renderer";
import FileTypeIcon from "../../../src/review/files/FileTypeIcon";

const render = (path: string) => renderToString(h(FileTypeIcon, { path }));

it("distinguishes TypeScript, Python and Markdown by glyph, not just color", async () => {
  expect(await render("src/component.TSX")).toContain(">TS</span>");
  expect(await render("types/shared.d.ts")).toContain(">TS</span>");
  expect(await render("scripts/build.py")).toContain(">Py</span>");
  expect(await render("docs/README.md")).toContain("lucide-book-open");
});

it("uses the basename and gives lockfiles precedence over their format", async () => {
  expect(await render("app/package-lock.json")).toContain('title="Lockfile"');
  expect(await render("docs.md/unknown")).toContain('title="File"');
  expect(await render("scripts/check.lock.py")).toContain('title="Python"');
});
