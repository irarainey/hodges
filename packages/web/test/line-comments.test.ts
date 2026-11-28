import { sourceDiffLines } from "@workspace/core/diff-lines";
import { expect, it } from "vitest";
import { splitLocation, unifiedLocation } from "../src/diff/line-comments";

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
