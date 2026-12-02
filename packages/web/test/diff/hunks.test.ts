import { sourceDiffLines } from "@workspace/core/diff-lines";
import { preparePullDiffLink } from "@workspace/core/repositories";
import { expect, it } from "vitest";
import { lineEvidence } from "../../../core/src/chat/line-explanation";
import { splitHunks } from "../../src/diff/hunks";

it.each(["\n", "\r\n"])(
  "keeps split, comment and explanation coordinates aligned across bare blank rows (%j)",
  async (eol) => {
    const file = {
      kind: "patch" as const,
      path: "a.ts",
      status: "modified",
      fingerprint: "hash",
      partial: false,
      patch: ["@@ -3,2 +11,2 @@", "", "-old", "+new", ""].join(eol),
    };
    const [block] = splitHunks(file.patch);
    expect(block.hunk?.after.text).toBe(`${eol}new${eol}`);
    const coords = sourceDiffLines(file.patch);
    expect(coords.get(1)).toEqual({ before: 3, after: 11, hunk: 0 });
    expect(coords.get(3)).toEqual({ after: 12, hunk: 0 });
    const { evidence } = lineEvidence(file, {
      path: file.path,
      revision: "r",
      fingerprint: file.fingerprint,
      side: "after",
      start: 11,
      end: 12,
    });
    expect(
      evidence.lines.filter((row) => row.selected).map((row) => row.after),
    ).toEqual([11, 12]);
    const link = await preparePullDiffLink(
      "https://dev.azure.com/org/proj/_git/repo/pullrequest/1",
      file,
    );
    expect(
      new URL(link({ side: "after", start: 11, end: 11 })).searchParams.get(
        "lineEndColumn",
      ),
    ).toBe("1");
    expect(sourceDiffLines(`@@ -3,2 +11,2 @@${eol} context${eol}`).size).toBe(
      1,
    );
  },
);

it("keeps separate source ranges rather than comparing across omitted code", () => {
  const patch =
    "@@ -15,2 +17,3 @@ fn\n line\n-old\n+new\n+extra\n@@ -300 +309 @@\n-x\n+y";
  expect(splitHunks(patch).map((block) => block.hunk)).toEqual([
    {
      id: 0,
      header: "@@ -15,2 +17,3 @@ fn",
      before: { start: 15, count: 2, text: "line\nold\n" },
      after: { start: 17, count: 3, text: "line\nnew\nextra\n" },
    },
    {
      id: 1,
      header: "@@ -300 +309 @@",
      before: { start: 300, count: 1, text: "x\n" },
      after: { start: 309, count: 1, text: "y\n" },
    },
  ]);
});

it("distinguishes an empty side, an added blank line, and an unterminated last line", () => {
  const added = splitHunks(
    "@@ -0,0 +1,2 @@\n+\n+hello\n\\ No newline at end of file\n",
  );
  expect(added[0].hunk).toEqual({
    id: 0,
    header: "@@ -0,0 +1,2 @@",
    before: { start: 0, count: 0, text: "" },
    after: { start: 1, count: 2, text: "\nhello" },
  });
  const removed = splitHunks(
    "@@ -1 +0,0 @@\n-hello\n\\ No newline at end of file",
  );
  expect(removed[0].hunk).toEqual({
    id: 0,
    header: "@@ -1 +0,0 @@",
    before: { start: 1, count: 1, text: "hello" },
    after: { start: 0, count: 0, text: "" },
  });
});

it("leaves clipped or unrecognised blocks to the unified view instead of inventing one side", () => {
  const patch =
    "raw preamble\n@@ -1 +1 @@\n-old\n+new\n@@ -40,2 +40,2 @@\n context\n-deleted\n@@ -50 +48 @@\n-before\n+after";
  const blocks = splitHunks(patch);
  expect(blocks.map(({ hunk }) => hunk?.id)).toEqual([
    undefined,
    0,
    undefined,
    2,
  ]);
  const lines = patch.split("\n");
  expect(
    blocks
      .filter(({ hunk }) => !hunk)
      .map(({ offset, length }) => lines.slice(offset, offset + length)),
  ).toEqual([["raw preamble"], ["@@ -40,2 +40,2 @@", " context", "-deleted"]]);
  expect(splitHunks("unknown patch")).toEqual([{ offset: 0, length: 1 }]);
});
