import { expect, it } from "vitest";
import { reviewBudget } from "../../../src/contracts/api";
import {
  parseBlockSummary,
  parseFileReport,
  parsePullReport,
  ReviewFormatError,
  reviewMetadata,
} from "../../../src/review/reports/parse";
import { fixtureScores } from "../../fixtures/risk-scores";

it("accepts one shared effect across blocks, but not a bullet without its own supporting references", () => {
  const budget = reviewBudget("file");
  const parse = (summary: string, blockRefs: number[][]) =>
    parseBlockSummary(JSON.stringify({ summary, blockRefs }), budget, 2);
  const shared = "Retried saves preserve the record ID.";
  expect(parse(shared, [[0, 1]])).toBe(shared);
  const separate = `- ${shared}\n  - Old records also receive IDs when loaded.`;
  expect(parse(separate, [[0], [1]])).toBe(separate);
  for (const refs of [[[0, 1]], [[0, 1], []]])
    expect(() => parse(separate, refs)).toThrow(ReviewFormatError);
});

it("unwraps a single Markdown code span or JSON fence without stripping identifiers from the review", () => {
  const budget = reviewBudget("whole PR");
  const json = JSON.stringify({
    scores: fixtureScores(0),
    summary: "Updates the `fixture` label.\n\nOnly the label changes.",
  });
  const plain = parsePullReport(json, budget);
  expect(plain.summary).toContain("`fixture`");
  for (const wrapped of [
    `\`\`\`\n${json}\n\`\`\``,
    `\`\`\` JSON \t\r\n${json}\r\n  \`\`\``,
    `~~~~json\n${json}\n~~~~`,
    `\`${json}\``,
    `\`\` ${json} \`\``,
  ])
    expect(parsePullReport(wrapped, budget)).toEqual(plain);
});

it("distinguishes malformed JSON from valid JSON that cannot be used as a review", () => {
  const budget = reviewBudget("whole PR");
  const json = JSON.stringify({ summary: "Updates the fixture." });
  for (const text of [
    `\`\`\`js\n${json}\n\`\`\``,
    `\`\`\`json\n${json}`,
    `\`\`\`json\n${json}\n\`\`\`\nMore text`,
    `\`\`${json}\``,
    `${json}\n${json}`,
    '```json\n{"summary":\n```',
  ])
    expect(() => parsePullReport(text, budget)).toThrow(/valid JSON/);
  for (const text of [json, `\`${json}\``])
    expect(() => parsePullReport(text, budget)).toThrow(
      /missing its scorecard/,
    );
  for (const text of ["[]", "null"])
    expect(() => parsePullReport(text, budget)).toThrow(/unexpected fields/);
});

it("bounds evidence, discloses omissions and never defaults an invalid response to low risk", () => {
  const evidence = reviewMetadata({
    title: "Change",
    description: "x".repeat(10_000),
    commits: { items: [], truncated: false },
    files: {
      items: Array.from({ length: 61 }, (_, i) => ({
        path: `file-${i}`,
        status: "added",
      })),
      truncated: false,
    },
  });
  expect(evidence.partial).toBe(true);
  expect(evidence.description.length).toBeLessThan(3500);
  for (const value of [
    { level: "low", summary: "Change", rationale: " " },
    { level: "approved", summary: "Looks good", rationale: "Routine" },
  ]) {
    expect(() =>
      parsePullReport(JSON.stringify(value), reviewBudget("whole PR")),
    ).toThrow();
  }
  const report = {
    scores: fixtureScores(null),
    summary:
      "The diff updates deployment settings.\n\nIt doesn't show which service reads those settings.",
  };
  expect(
    parsePullReport(JSON.stringify(report), reviewBudget("whole PR", "short")),
  ).toEqual({ ...report, level: "unrated" });
});

it("rejects an incomplete or invalid scorecard and a model-selected level", () => {
  const paragraph = Array(30).fill("evidence").join(" ");
  const report = {
    summary: `${paragraph}\n\n${paragraph}`,
    scores: fixtureScores(1),
  };
  const { correctness, ...missingArea } = report.scores;
  const invalid = [
    missingArea,
    { ...report.scores, architecture: correctness, complexity: correctness },
    { ...report.scores, other: correctness },
    ...[-1, 5, 1.5, "0", "4", undefined].map((score) => ({
      ...report.scores,
      correctness: { ...correctness, score },
    })),
    { ...report.scores, correctness: { score: null, reason: " " } },
    { ...report.scores, correctness: { score: 2, reason: "x".repeat(241) } },
  ];
  for (const payload of [
    ...invalid.map((scores) => ({ ...report, scores })),
    { ...report, level: "dangerous" },
  ]) {
    expect(() =>
      parsePullReport(
        JSON.stringify(payload),
        reviewBudget("whole PR", "short"),
      ),
    ).toThrow(ReviewFormatError);
  }
});

it("requests the appropriate score format when a model returns a bare null", () => {
  const data = {
    summary: "Updates a fixture.\n\nOnly the label changes.",
    scores: { ...fixtureScores(0), correctness: null },
  };
  for (const scope of ["file", "commit", "whole PR"] as const) {
    const budget = reviewBudget(scope);
    expect(() =>
      scope === "file"
        ? parseFileReport(JSON.stringify({ ...data, findings: [] }), budget, "")
        : parsePullReport(JSON.stringify(data), budget),
    ).toThrow(
      expect.objectContaining({
        correction: expect.stringContaining(
          scope === "file"
            ? "an object with score and reason for 1, 2 or null"
            : "Each area needs an object with score and reason",
        ),
      }),
    );
  }
});
