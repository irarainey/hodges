import { expect, it } from "vitest";
import { reviewBudget } from "../../../src/contracts/api";
import {
  parseFileReport,
  ReviewFormatError,
} from "../../../src/review/reports/parse";
import { scorecards } from "../../../src/review/reports/risk";
import { fixtureScores } from "../../fixtures/risk-scores";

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
  removal: "Removing the guard discards the old value when saving fails.",
};
const added = {
  area: finding.area,
  kind: finding.kind,
  line: "+91:92",
  comment:
    "The new save path overwrites the last copy before the write finishes.",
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

it("accepts old-side, new-side and visible partial hunk ranges", () => {
  const report = parse([finding, added]);
  expect(report.findings).toMatchObject([
    { kind: "loss", side: "before", startLine: 18, endLine: 19 },
    { kind: "loss", side: "after", startLine: 91, endLine: 92 },
  ]);
  expect(report.scores).toMatchObject({
    correctness: { score: 3, reason: finding.removal },
  });
  expect(
    parse([{ ...added, line: "+1" }], "@@ -0,0 +1,2 @@\n+one\n+two").findings,
  ).toMatchObject([{ side: "after", startLine: 1, endLine: 1 }]);
});

it("asks for reassessment rather than publishing an ordinary finding against removed content", () => {
  expect(() => parse([{ ...added, line: "-18" }])).toThrow(
    expect.objectContaining({
      correction: expect.stringContaining("what now fails without it"),
    }),
  );
  expect(() => parse([{ ...finding, line: "+91" }])).toThrow(ReviewFormatError);
});

it.each(["code", "configuration"] as const)(
  "keeps evidence for all four serious %s areas without dropping or lowering a score",
  (profile) => {
    const areas = Object.keys(scorecards[profile]);
    const findings = areas.map((area, i) => ({
      ...added,
      area,
      line: `+${i + 1}`,
    }));
    const data = {
      summary: "Changes four operations.\n\nEach can now fail independently.",
      scores: Object.fromEntries(areas.map((area) => [area, 4])),
      findings,
    };
    const read = (input: typeof data) =>
      parseFileReport(
        JSON.stringify(input),
        reviewBudget("file"),
        "@@ -0,0 +1,4 @@\n+one\n+two\n+three\n+four",
        profile,
      );
    const report = read(data);
    expect(report.level).toBe("dangerous");
    expect(report.findings.map((f) => f.area)).toEqual(areas);
    expect(() => read({ ...data, findings: findings.slice(1) })).toThrow(
      ReviewFormatError,
    );
    expect(() =>
      read({ ...data, findings: [...findings, findings[0]] }),
    ).toThrow(ReviewFormatError);
  },
);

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
    { removal: "   " },
    { removal: "two\nlines" },
    { removal: "x".repeat(97) },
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
