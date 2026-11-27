import { expect, it } from "vitest";
import { reviewBudget } from "../src/contracts";
import { numberedPatch } from "../src/diff-lines";
import { parseFileReport, ReviewFormatError } from "../src/pull-report";
import { fixtureScores } from "./risk-fixture";

const patch =
  "@@ -17,3 +30,2 @@\n keep\n-old guard\n-old save\n+new save\n@@ -90,0 +91,6 @@\n+entry\n+exit";
const scores = {
  ...fixtureScores(0),
  correctness: 3,
};
const finding = {
  area: "correctness",
  kind: "loss",
  line: "-18:19",
  comment: "Removing the guard discards the old value when saving fails.",
};
const parse = (findings: unknown[], diff = patch) =>
  parseFileReport(
    JSON.stringify({
      summary:
        "Replaces the save path.\n\nSaving no longer checks the old guard.",
      scores,
      findings,
    }),
    reviewBudget("file"),
    diff,
  );

it("labels only changed source lines and accepts old-side, new-side and visible partial hunk ranges", () => {
  expect(numberedPatch(patch)).toBe(
    "@@ -17,3 +30,2 @@\n keep\n-18: old guard\n-19: old save\n+31: new save\n@@ -90,0 +91,6 @@\n+91: entry\n+92: exit",
  );
  const added = { ...finding, line: "+91:92" };
  const report = parse([finding, added]);
  expect(report.findings).toMatchObject([
    { kind: "loss", side: "before", startLine: 18, endLine: 19 },
    { kind: "loss", side: "after", startLine: 91, endLine: 92 },
  ]);
  expect(report.scores).toMatchObject({
    correctness: { score: 3, reason: finding.comment },
  });
  expect(
    parse([{ ...added, line: "+1" }], "@@ -0,0 +1,2 @@\n+one\n+two").findings,
  ).toMatchObject([{ side: "after", startLine: 1, endLine: 1 }]);
});

it("rejects context, wrong sides, gaps between hunks, truncated tails and invalid or minor findings", () => {
  for (const invalid of [
    { line: "-17" },
    { line: "+18" },
    { line: "-18:20" },
    { line: "+92:93" },
    { line: "-19:18" },
    { line: "-18.5" },
    { line: 18 },
    { line: "18" },
    { line: "-18\n" },
    { kind: "awareness" },
    { area: "clarity" },
    { area: "architecture" },
    { area: "maintainability" },
    { comment: "   " },
    { comment: "two\nlines" },
    { comment: "x".repeat(97) },
    { side: "both" },
  ])
    expect(() => parse([{ ...finding, ...invalid }])).toThrow(
      ReviewFormatError,
    );
  expect(() =>
    parse([finding], "@@ -18 +0,0 @@\n-one\n@@ -19 +0,0 @@\n-two"),
  ).toThrow(ReviewFormatError);
  expect(() => parse([finding], "--- old\n+++ new\n-one\n-two")).toThrow(
    ReviewFormatError,
  );
  expect(() => parse(Array(4).fill(finding))).toThrow(ReviewFormatError);
  expect(parse([finding, finding]).findings).toHaveLength(1);
});

it("expands explicitly OK areas without generating filler, but never treats a missing or unknown area as OK", () => {
  const card = Object.fromEntries(Object.keys(scores).map((k) => [k, 0]));
  const read = (scores: unknown) =>
    parseFileReport(
      JSON.stringify({
        summary:
          "Renames the display label.\n\nThe button keeps its existing action.",
        scores,
        findings: [],
      }),
      reviewBudget("file"),
      "",
    );
  expect(read(card)).toMatchObject({
    level: "ok",
    scores: { maintainability: { score: 0 } },
    findings: [],
  });
  expect(read(0)).toEqual(read(card));
  expect(() => read({ ...card, security: undefined })).toThrow(
    ReviewFormatError,
  );
  expect(() => read({ ...card, security: null })).toThrow(ReviewFormatError);
  expect(() => read({ ...card, security: 3 })).toThrow(ReviewFormatError);
  expect(() =>
    read({
      ...card,
      maintainability: { score: 3, reason: "Callers need to update imports." },
    }),
  ).toThrow(ReviewFormatError);
  expect(() =>
    parseFileReport(
      JSON.stringify({
        summary: "Changes a label.",
        scores,
        rationale: "No issue.",
      }),
      reviewBudget("file"),
      "",
    ),
  ).toThrow(ReviewFormatError);
});
