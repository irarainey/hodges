import { isInlineComments } from "@workspace/core/contracts";
import { expect, it } from "vitest";
import { isInlineCommentRevision } from "../../src/contracts/inline-comments";
import { inlineComment } from "../fixtures/inline-comment";

it("requires a canonical comparison with full source and base commit IDs", () => {
  const sha = "a".repeat(40);
  expect(isInlineCommentRevision(JSON.stringify([sha, sha]))).toBe(true);
  for (const bad of [
    sha,
    JSON.stringify([sha, null]),
    `["${sha}", "${sha}"]`,
    JSON.stringify(["iteration", 2]),
    [sha, sha],
  ]) {
    expect(isInlineCommentRevision(bad)).toBe(false);
  }
});

it("rejects unknown fields, invalid positions and duplicate IDs at the display boundary", () => {
  expect(isInlineComments([inlineComment])).toBe(true);
  expect(isInlineComments([{ ...inlineComment, earlierVersion: true }])).toBe(
    true,
  );
  const { side, line, ...file } = inlineComment;
  const reported = { side, line, iteration: 2 };
  expect(isInlineComments([{ ...file, unplaced: true, reported }])).toBe(true);
  for (const bad of [
    { line: 0 },
    { side: "other" },
    { iteration: -1 },
    { extra: "private" },
  ])
    expect(
      isInlineComments([
        { ...file, unplaced: true, reported: { ...reported, ...bad } },
      ]),
    ).toBe(false);
  expect(
    isInlineComments([{ ...inlineComment, parentId: "another-comment" }]),
  ).toBe(true);
  for (const bad of [
    { line: 0 },
    { line: 1.5 },
    { side: "any" },
    { unplaced: true },
    { reported },
    { earlierVersion: false },
    { status: "other" },
    { status: false },
    { status: "open", extra: "private" },
    { path: "x\0y" },
    { createdAt: "not a date" },
    { privateToken: "secret" },
    { parentId: "" },
    { parentId: inlineComment.id },
    { parentId: 1 },
    { parentId: "other", privateToken: "secret" },
  ]) {
    expect(isInlineComments([{ ...inlineComment, ...bad }])).toBe(false);
  }
  expect(isInlineComments([inlineComment, inlineComment])).toBe(false);
});
