import { sourceDiffLines } from "@workspace/core/diff-lines";
import { preparePullDiffLink } from "@workspace/core/repositories";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  bindCommentDrag,
  createDiffSelection,
} from "../../src/diff/comment-drag";
import {
  preferUpdatedContext,
  splitLocation,
  unifiedLocation,
} from "../../src/diff/line-comments";

it("hands a multi-line selection to GitLab's Changes tab at its first selected line", async () => {
  const mr = "https://gitlab.com/group/subgroup/project/-/merge_requests/7";
  const file = {
    path: "src/source.ts",
    patch: "@@ -8 +24,2 @@\n-old\n+one\n+two",
  };
  const range = unifiedLocation(sourceDiffLines(file.patch), 2, 3);
  expect.assert(range);
  const linkFor = await preparePullDiffLink(mr, file);
  const link = new URL(linkFor(range));
  expect(link.origin + link.pathname).toBe(`${mr}/diffs`);
  expect(link.hash).toMatch(/^#line_[a-f0-9]{9}_A24$/);
  expect(link.search).toBe("");
});

it.each([false, true])(
  "keeps an inclusive row range until a separate icon click (drag from icon: %s)",
  async (fromIcon) => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("HTMLElement", EventTarget);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const host = Object.assign(new HTMLElement(), {
      setPointerCapture() {},
      hasPointerCapture: () => false,
    });
    const select = vi.fn();
    const file = {
      path: "new.ts",
      patch: "@@ -8,2 +24,4 @@\n-old\n+one\n+two\n+three\r\n tail",
    };
    const pull = "https://dev.azure.com/org/proj/_git/repo/pullrequest/1";
    const linkFor = await preparePullDiffLink(pull, file);
    const lines = sourceDiffLines(file.patch);
    const activate = vi.fn(
      (row: number, rows?: { first: number; last: number }) => {
        const loc = unifiedLocation(
          lines,
          rows?.first ?? row,
          rows?.last ?? row,
        );
        expect.assert(loc);
        return new URL(linkFor(loc));
      },
    );
    const binding = bindCommentDrag(
      host,
      createDiffSelection(),
      "unified",
      (e) => ({ row: e.clientY, icon: e.clientX === 0 }),
      select,
      activate,
    );
    onTestFinished(() => binding.dispose());
    const pointer = (type: string, row: number, icon = false) =>
      (type === "pointerdown" ? host : window).dispatchEvent(
        Object.assign(new Event(type), {
          pointerId: 1,
          isPrimary: true,
          button: 0,
          clientX: icon ? 0 : 20,
          clientY: row,
        }),
      );

    pointer("pointerdown", 4, fromIcon);
    pointer("pointermove", 2);
    pointer("pointerup", 2);
    expect(select).toHaveBeenLastCalledWith({ first: 2, last: 4 });
    expect(activate).not.toHaveBeenCalled();

    pointer("pointerdown", 3, true);
    pointer("pointerup", 3, true);
    expect(activate.mock.calls).toEqual([[3, { first: 2, last: 4 }]]);
    const destination = activate.mock.results[0].value;
    expect(destination.origin + destination.pathname).toBe(pull);
    expect(Object.fromEntries(destination.searchParams)).toMatchObject({
      _a: "files",
      path: "/new.ts",
      line: "24",
      lineEnd: "26",
      lineStartColumn: "1",
      lineEndColumn: "6",
    });

    pointer("pointerdown", 1);
    pointer("pointermove", 2);
    pointer("pointercancel", 2);
    pointer("pointerup", 2);
    expect(binding.selectionFor(3)).toEqual({ first: 2, last: 4 });
    expect(activate).toHaveBeenCalledTimes(1);
    pointer("pointerdown", 5, true);
    pointer("pointerup", 5, true);
    expect(activate).toHaveBeenLastCalledWith(5, { first: 5, last: 5 });
    expect(binding.selectionFor(3)).toBeUndefined();
  },
);

it("retains a range across menu and chat input and restores it when its pane remounts", () => {
  vi.stubGlobal("window", new EventTarget());
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const selection = createDiffSelection();
  vi.stubGlobal("HTMLElement", EventTarget);
  const bind = (pane: string, paint = vi.fn()) =>
    bindCommentDrag(
      new HTMLElement(),
      selection,
      pane,
      () => undefined,
      paint,
      vi.fn(),
    );
  const firstPane = bind("0:before");
  const range = { first: 3, last: 6 };
  firstPane.remember(range);
  window.dispatchEvent(
    Object.assign(new Event("pointerdown"), { isPrimary: true, button: 0 }),
  );
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(
    Object.assign(new Event("keydown"), { key: "ArrowLeft" }),
  );
  expect(firstPane.selectionFor(5)).toEqual(range);
  firstPane.dispose();
  const paint = vi.fn();
  const remounted = bind("0:before", paint);
  const other = bind("0:after");
  onTestFinished(() => {
    remounted.dispose();
    other.dispose();
  });
  expect(paint).toHaveBeenLastCalledWith(range);
  other.remember({ first: 1, last: 2 });
  expect(remounted.selectionFor(5)).toBeUndefined();
  expect(paint).toHaveBeenLastCalledWith(undefined);
  expect(other.selectionFor(1)).toEqual({ first: 1, last: 2 });
});

it("maps unified selections to one source side without crossing headers or missing lines", () => {
  const lines = sourceDiffLines(
    "@@ -7,3 +12,3 @@\n context\n-old\n+new\n tail\n@@ -21 +25,2 @@\n more\n+last\n",
  );
  expect(unifiedLocation(lines, 1, 4)).toEqual({
    side: "after",
    start: 12,
    end: 14,
  });
  expect(unifiedLocation(lines, 2, 3)).toEqual({
    side: "after",
    start: 13,
    end: 13,
  });
  expect(unifiedLocation(lines, 2, 2)).toEqual({
    side: "before",
    start: 8,
    end: 8,
  });
  expect(unifiedLocation(lines, 3, 4)).toEqual({
    side: "after",
    start: 13,
    end: 14,
  });
  expect(unifiedLocation(lines, 6, 6)).toEqual({
    side: "after",
    start: 25,
    end: 25,
  });
  for (const [first, last] of [
    [4, 6],
    [0, 0],
    [8, 8],
  ])
    expect(unifiedLocation(lines, first, last)).toBeUndefined();
});

it("links unchanged Before lines to their actual After coordinates, but never guesses replacements", () => {
  const lines = sourceDiffLines(
    "@@ -12,4 +25,4 @@\n-old\n+new\n same\n also same\n last",
  );
  expect(
    preferUpdatedContext(lines, { side: "before", start: 13, end: 15 }),
  ).toEqual({ side: "after", start: 26, end: 28 });
  const removed = { side: "before", start: 12, end: 12 } as const;
  expect(preferUpdatedContext(lines, removed)).toEqual(removed);
});

it("uses the clicked split side and ignores a trailing column-one endpoint or a selection elsewhere", () => {
  const source = { start: 61, count: 4, text: "" };
  const selection = { startLineNumber: 1, endLineNumber: 4, endColumn: 1 };
  expect(splitLocation("before", source, 2, selection)).toEqual({
    side: "before",
    start: 61,
    end: 63,
  });
  expect(splitLocation("after", source, 4, selection)).toEqual({
    side: "after",
    start: 64,
    end: 64,
  });
  expect(splitLocation("after", source, 5, null)).toBeUndefined();
});
