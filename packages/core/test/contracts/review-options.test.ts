import { expect, it } from "vitest";
import { reviewBudget } from "../../src/contracts/api";
import { reviewPrompt } from "../../src/copilot/prompts";
import {
  parseFileReport,
  parsePullReport,
  ReviewFormatError,
} from "../../src/review/reports/parse";
import { fixtureScores } from "../fixtures/risk-scores";

it.each([
  ["short", 175, 250, 390],
  ["medium", 275, 350, 585],
  ["long", 475, 550, 975],
] as const)(
  "enforces the %s summary budget and format for each review scope",
  (length, fileMax, commitMax, prMax) => {
    const words = (n: number) => Array(n).fill("changed").join(" ");
    const limits = { file: fileMax, commit: commitMax, "whole PR": prMax };
    for (const scope of ["file", "whole PR", "commit"] as const) {
      const budget = reviewBudget(scope, length);
      const max = limits[scope];
      const { instruction } = reviewPrompt(scope, budget);
      expect(instruction).toContain(`summary: at most ${max} words`);
      expect(instruction).toContain("one level of nesting");
      expect(instruction).not.toContain("rationale");
      const parse = (value: object) =>
        scope === "file"
          ? parseFileReport(JSON.stringify(value), budget, "")
          : parsePullReport(
              JSON.stringify({
                ...(scope === "whole PR" && { changeCount: 1 }),
                ...value,
              }),
              budget,
            );
      const report = {
        summary: `${words(Math.floor(max / 2))}\n\n${words(Math.ceil(max / 2))}`,
        scores: fixtureScores(0),
        ...(scope === "file" && { findings: [] }),
      };
      expect(parse(report)).toEqual({
        ...report,
        ...(scope === "whole PR" && { changeCount: 1 }),
        level: "ok",
      });
      for (const summary of [
        words(max),
        "First.\n\nSecond.\n\nThird.",
        "First.\n\n- One independent change.\n- Another change.",
        `- ${words(max - 2)}\n  - Repair.\n  - Remove.`,
      ]) {
        expect(parse({ ...report, summary }).summary).toBe(summary);
      }
      for (const patch of [
        { summary: " " },
        { summary: `${report.summary} more` },
        { summary: `First.\n\n${"a".repeat(budget.summary.chars)}` },
        { summary: "# Heading\n\nSecond." },
        { summary: "First.\n\n- " },
        { summary: "First.\n\n- git status" },
        { summary: "  - No parent feature." },
        { summary: "- One feature.\n\nSeparate paragraph.\n  - Orphan." },
        { summary: "- One feature.\n  - Child.\n    - Too deep." },
        { summary: "- One feature.\n  - git status" },
        {
          summary:
            "The label changes.\n\nHere is the implementation: `print(1)`.",
        },
        { summary: "What changed: a label.\n\nThe handler is unchanged." },
        {
          summary:
            "A label changes.\n\n**Why this rating:** Only the text changes.",
        },
        { rationale: "A separate rating explanation." },
        { extra: "Additional findings" },
        {
          scores: {
            ...report.scores,
            security: { score: 1, reason: "const label = 1;" },
          },
        },
        {
          scores: {
            ...report.scores,
            security: {
              score: 0,
              reason: "a".repeat(budget.reasonChars + 1),
            },
          },
        },
      ]) {
        expect(() => parse({ ...report, ...patch })).toThrow(ReviewFormatError);
      }
    }
  },
);

it("accepts optional, populated peer sections only in a whole-PR overview", () => {
  const lead = "Operators can recover interrupted jobs without starting over.";
  const recovery = "### Jobs resume from the last checkpoint";
  const exports = "### Auditors can export past runs";
  const body =
    "The worker reloads its saved position.\n- Jobs without a checkpoint still start over.";
  const summary = [
    lead,
    recovery,
    body,
    exports,
    "The export includes archived runs.",
  ].join("\n\n");
  const report = (summary: string, changeCount?: number) =>
    JSON.stringify({ summary, scores: fixtureScores(0), changeCount });
  const overview = (s: string) =>
    parsePullReport(report(s, 1), reviewBudget("whole PR")).summary;
  expect(overview(summary)).toBe(
    summary.replace("The export includes", "- The export includes"),
  );
  expect(overview(lead)).toBe(lead);
  expect(() =>
    overview(summary.replace(exports, "#### Exporting runs")),
  ).toThrow(
    expect.objectContaining({
      correction: expect.stringContaining("descriptive '### ' subheadings"),
    }),
  );
  for (const invalid of [
    summary.slice(lead.length + 2),
    summary.slice(0, summary.indexOf(exports)).trimEnd(),
    summary.replace(body, ""),
    summary.slice(0, summary.lastIndexOf("\n\n")),
    summary.replace(exports, recovery),
    summary.replace(exports, "###"),
    summary.replace(exports, "Exporting runs\n---"),
    summary.replace(exports, "### Implementation"),
    summary.replace(exports, "### git status"),
  ])
    expect(() => overview(invalid)).toThrow(ReviewFormatError);
  expect(() =>
    parsePullReport(report(summary), reviewBudget("commit")),
  ).toThrow(ReviewFormatError);
  expect(() =>
    parseFileReport(
      JSON.stringify({ summary, scores: 0, findings: [] }),
      reviewBudget("file"),
      "",
    ),
  ).toThrow(ReviewFormatError);
});

it.each(["short", "medium", "long"] as const)(
  "preserves %s commit thresholds and leaves file reviews unchanged",
  (length) => {
    for (const [reviewed, reviewedChangedLines, scale] of [
      [7, 149, 1],
      [8, 0, 1.5],
      [1, 150, 1.5],
      [25, 10, 2],
      [1, 600, 2],
      [1000, 100_000, 2],
    ]) {
      const evidence = {
        coverage: {
          listed: reviewed,
          reviewed,
          partialDiffs: 0,
          listTruncated: false,
        },
        reviewedChangedLines,
      };
      const base = reviewBudget("commit", length);
      const budget = reviewBudget("commit", length, evidence);
      expect(budget.summary.max).toBe(Math.round(base.summary.max * scale));
      expect(budget.maxOutputTokens).toBe(base.maxOutputTokens * scale);
      expect(reviewBudget("file", length, evidence)).toEqual(
        reviewBudget("file", length),
      );
    }
  },
);

it.each([
  ["short", 650],
  ["medium", 1000],
  ["long", 1500],
] as const)(
  "gives %s overviews gradually more room for breadth and volume, up to a ceiling",
  (length, ceiling) => {
    function budget(reviewed: number, reviewedChangedLines: number) {
      return reviewBudget("whole PR", length, {
        coverage: {
          listed: 3000,
          reviewed,
          partialDiffs: 0,
          listTruncated: false,
        },
        reviewedChangedLines,
      });
    }
    expect(budget(1, 10)).toEqual(reviewBudget("whole PR", length));
    for (const [smaller, larger] of [
      [budget(24, 200), budget(25, 200)],
      [budget(60, 200), budget(60, 800)],
      [budget(100, 800), budget(400, 800)],
    ]) {
      expect(larger.summary.max).toBeGreaterThan(smaller.summary.max);
      expect(larger.maxOutputTokens).toBeGreaterThan(smaller.maxOutputTokens);
    }
    expect(budget(3000, 100000).summary.max).toBe(ceiling);
  },
);
