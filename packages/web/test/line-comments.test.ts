import { sourceDiffLines } from "@workspace/core/diff-lines";
import { expect, it, onTestFinished, vi } from "vitest";
import { bindCommentDrag } from "../src/diff/comment-drag";
import { splitLocation, unifiedLocation } from "../src/diff/line-comments";

it("keeps a gutter drag as a selection until a separate click, and never opens a cancelled drag", () => {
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
  const activate = vi.fn();
  const binding = bindCommentDrag(host, (e) => e.clientY, select, activate);
  onTestFinished(() => binding.dispose());
  const pointer = (type: string, row: number) =>
    host.dispatchEvent(
      Object.assign(new Event(type), {
        pointerId: 1,
        isPrimary: true,
        button: 0,
        clientX: 0,
        clientY: row,
      }),
    );

  pointer("pointerdown", 4);
  pointer("pointermove", 2);
  pointer("pointerup", 2);
  expect(select).toHaveBeenLastCalledWith(4, 2);
  expect(activate).not.toHaveBeenCalled();

  select.mockClear();
  pointer("pointerdown", 3);
  pointer("pointerup", 3);
  expect(select).not.toHaveBeenCalled();
  expect(activate.mock.calls).toEqual([[3]]);

  pointer("pointerdown", 1);
  pointer("pointermove", 2);
  pointer("pointercancel", 2);
  pointer("pointerup", 2);
  expect(select).toHaveBeenLastCalledWith(1, undefined);
  expect(activate).toHaveBeenCalledTimes(1);
});

it("maps unified selections to one source side without crossing headers or missing lines", () => {
  const lines = sourceDiffLines(
    "@@ -7,3 +12,3 @@\n context\n-old\n+new\n tail\n@@ -21 +25,2 @@\n more\n+last\n",
  );
  expect(unifiedLocation(lines, 1, 2)).toEqual({
    side: "before",
    start: 7,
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
    [2, 3],
    [4, 6],
    [0, 0],
    [8, 8],
  ])
    expect(unifiedLocation(lines, first, last)).toBeUndefined();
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
