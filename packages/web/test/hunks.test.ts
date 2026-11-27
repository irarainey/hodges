import { expect, it } from "vitest";
import { splitHunks } from "../src/diff/hunks";

it("keeps separate source ranges rather than comparing across omitted code", () => {
  const patch =
    "@@ -15,2 +17,3 @@ fn\n line\n-old\n+new\n+extra\n@@ -300 +309 @@\n-x\n+y";
  expect(splitHunks(patch)).toEqual({
    incomplete: false,
    hunks: [
      {
        id: 0,
        before: { start: 15, count: 2, text: "line\nold\n" },
        after: { start: 17, count: 3, text: "line\nnew\nextra\n" },
      },
      {
        id: 1,
        before: { start: 300, count: 1, text: "x\n" },
        after: { start: 309, count: 1, text: "y\n" },
      },
    ],
  });
});

it("distinguishes an empty side, an added blank line, and an unterminated last line", () => {
  const added = splitHunks(
    "@@ -0,0 +1,2 @@\n+\n+hello\n\\ No newline at end of file\n",
  );
  expect(added.hunks[0]).toEqual({
    id: 0,
    before: { start: 0, count: 0, text: "" },
    after: { start: 1, count: 2, text: "\nhello" },
  });
  const removed = splitHunks(
    "@@ -1 +0,0 @@\n-hello\n\\ No newline at end of file",
  );
  expect(removed.hunks[0]).toEqual({
    id: 0,
    before: { start: 1, count: 1, text: "hello" },
    after: { start: 0, count: 0, text: "" },
  });
});

it("leaves clipped or unrecognised blocks to the unified view instead of inventing one side", () => {
  const { hunks, incomplete } = splitHunks(
    "@@ -1 +1 @@\n-old\n+new\n@@ -40,2 +40,2 @@\n context\n-deleted",
  );
  expect(hunks).toHaveLength(1);
  expect(incomplete).toBe(true);
  expect(splitHunks("unknown patch")).toEqual({ hunks: [], incomplete: true });
});
