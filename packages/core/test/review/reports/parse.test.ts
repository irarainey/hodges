import { expect, it } from "vitest";
import {
  displayOverviewSummary,
  reviewBudget,
} from "../../../src/contracts/api";
import { exceptionDetails } from "../../../src/observability/exception-details";
import {
  parseBlockSummary,
  parseFileReport,
  parsePullReport,
  ReviewFormatError,
  reviewMetadata,
} from "../../../src/review/reports/parse";
import { fixtureScores } from "../../fixtures/risk-scores";

it("keeps generic type names in prose without accepting commands, blocks or expressions", () => {
  const parse = (summary: string) =>
    parseFileReport(
      JSON.stringify({ summary, scores: 0, findings: [] }),
      reviewBudget("file"),
      "",
    );
  expect(parse("Workers now resume a `Job<T>` after a restart.").level).toBe(
    "ok",
  );
  for (const [summary, kind] of [
    ["Run: git status", "shell-command"],
    ["```text\nprivate-value\n```", "code-fence"],
    ["Invokes `Job<T>(input)`.", "invalid-inline-identifier"],
    ["Uses `Job<script>`.", "script-tag"],
  ])
    expect(() => parse(summary)).toThrow(
      expect.objectContaining({ field: "summary", kind }),
    );
  expect(() =>
    parseFileReport(
      JSON.stringify({
        summary: "Updates the worker.",
        scores: { ...fixtureScores(0), correctness: 3 },
        findings: [
          {
            area: "correctness",
            kind: "failure",
            line: "+1",
            comment: "Drops the `private-value.",
          },
        ],
      }),
      reviewBudget("file"),
      "@@ -1 +1 @@\n-old\n+new",
    ),
  ).toThrow(
    expect.objectContaining({
      field: "finding-comment",
      kind: "unbalanced-backticks",
    }),
  );
});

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
    changeCount: 1,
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
    parsePullReport(
      JSON.stringify({ changeCount: 1, ...report }),
      reviewBudget("whole PR", "short"),
    ),
  ).toEqual({ ...report, level: "unrated", changeCount: 1 });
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
        JSON.stringify({ changeCount: 1, ...payload }),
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
        : parsePullReport(
            JSON.stringify({
              ...(scope === "whole PR" && { changeCount: 1 }),
              ...data,
            }),
            budget,
          ),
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

it("identifies the scorecard rule and only exposes known areas across retries", () => {
  const scores = fixtureScores(0);
  const { security, ...withoutSecurity } = scores;
  const cases: [unknown, string, string?][] = [
    [null, "scorecard-shape"],
    [withoutSecurity, "scorecard-missing-area", "security"],
    [{ ...scores, "private-extra": security }, "scorecard-extra-area"],
    [{ ...scores, security: null }, "score-entry-shape", "security"],
    [
      { ...scores, security: { ...security, score: "private-score" } },
      "score-value",
      "security",
    ],
    [
      { ...scores, security: { ...security, reason: " " } },
      "score-reason-empty",
      "security",
    ],
    [
      { ...scores, security: { ...security, reason: "private-\nreason" } },
      "score-reason-multiline",
      "security",
    ],
    [
      { ...scores, security: { ...security, reason: "x".repeat(161) } },
      "score-reason-length",
      "security",
    ],
  ];
  for (const [invalid, rule, scoreArea] of cases) {
    const read = () =>
      parsePullReport(
        JSON.stringify({
          changeCount: 1,
          summary: "Updates an example.",
          scores: invalid,
        }),
        reviewBudget("whole PR"),
      );
    try {
      read();
    } catch (error) {
      expect.assert(error instanceof ReviewFormatError);
      const exhausted = new ReviewFormatError(error.correction, error.kind, {
        retries: 3,
        cause: error,
      });
      for (const failure of [error, exhausted]) {
        const details = exceptionDetails(failure);
        expect(details.rule).toBe(rule);
        expect(details.scoreArea).toBe(scoreArea);
        expect(JSON.stringify(details)).not.toContain("private-");
        if (scoreArea) expect(failure.correction).toContain(scoreArea);
      }
      continue;
    }
    expect.fail("Invalid scorecard was accepted");
  }
});

it("asks to shorten just the overlong file reason without copying its text", () => {
  const budget = reviewBudget("file");
  const payload = JSON.stringify({
    summary: "A failed save blocks export.",
    findings: [],
    scores: {
      ...fixtureScores(0),
      correctness: { score: 2, reason: "private explanation ".repeat(7) },
    },
  });
  expect(() => parseFileReport(payload, budget, "")).toThrow(
    expect.objectContaining({
      kind: "score-reason-length",
      scoreArea: "correctness",
      correction: expect.stringContaining(
        `Shorten only the correctness reason to one line of at most ${budget.reasonChars} characters`,
      ),
    }),
  );
});

it("keeps the count alone above the change breakdown without repeating it in reconciled drafts", () => {
  const summary =
    "### Jobs resume after a restart\n\n- Jobs resume at their checkpoint.\n  - Runs without a checkpoint start over.\n\n### Operators can export the audit log\n\n- The export includes archived runs.";
  const parse = (changeCount: unknown, text = summary) =>
    parsePullReport(
      JSON.stringify({ changeCount, summary: text, scores: fixtureScores(0) }),
      reviewBudget("whole PR"),
    ).summary;
  const expected = `There are two main changes implemented in this PR.\n\n${summary}`;
  expect(parse(2)).toBe(expected);
  expect(parse(2, summary.replace("- The export", "The export"))).toBe(
    expected,
  );
  expect(parse(2, expected)).toBe(expected);
  expect(parse(2, expected.replace("two", "2"))).toBe(expected);
  const saved = `There are two main changes to review.\n\n${summary}`;
  expect(parse(2, saved)).toBe(expected);
  expect(displayOverviewSummary(saved)).toBe(expected);
  expect(displayOverviewSummary(expected, "MR")).toBe(
    `There are two main changes implemented in this MR.\n\n${summary}`,
  );
  expect(() => parse(1, expected)).toThrow(
    expect.objectContaining({ kind: "overview-change-count" }),
  );
  expect(() => parse(14, expected)).toThrow(
    expect.objectContaining({ kind: "overview-change-count" }),
  );
  for (const [n, words] of [
    [14, "fourteen"],
    [21, "twenty-one"],
    [114, "one hundred and fourteen"],
  ] as const) {
    const body = Array.from(
      { length: n },
      (_, i) => `### Update ${i + 1}\n- Readers see it.`,
    ).join("\n");
    expect(parse(n, body)).toBe(
      `There are ${words} main changes implemented in this PR.\n\n${body}`,
    );
  }
  expect(() =>
    parse(2, "- Jobs resume.\n- Operators can export the log."),
  ).toThrow(
    expect.objectContaining({
      kind: "summary-layout",
      correction: expect.stringContaining("'### ' subheading"),
    }),
  );
  for (const breakdown of [
    summary,
    "- Jobs resume.\n- Operators can export the log.",
  ])
    expect(() => parse(2, `Jobs and exports change.\n\n${breakdown}`)).toThrow(
      ReviewFormatError,
    );
  const single =
    "Jobs resume at their checkpoint.\n\nA test covers recovery after a restart.";
  expect(parse(1, single)).toBe(single);
  for (const invalid of [undefined, null, "2", -1, 1.5])
    expect(() => parse(invalid)).toThrow(ReviewFormatError);
});
