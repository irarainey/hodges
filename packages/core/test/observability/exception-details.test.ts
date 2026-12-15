import { expect, it } from "vitest";
import { reviewBudget } from "../../src/contracts/review-options";
import { pullReviewPrompt } from "../../src/copilot/prompts";
import {
  activityLog,
  diagnosticLine,
} from "../../src/observability/activity-log";
import type { PullEvidence } from "../../src/review/overview/evidence";
import { parsePullReport } from "../../src/review/reports/parse";
import { fixtureScores } from "../fixtures/risk-scores";

it("budgets the model's breakdown separately from the counted opening and logs only length on rejection", () => {
  const evidence: PullEvidence = {
    scope: "whole PR",
    expectedChangeCount: 2,
    profile: "code",
    changes: [
      {
        path: "private-fixture.ts",
        status: "modified",
        severity: "ok",
        summary: "Adds recovery and export.",
      },
    ],
    partial: false,
    reviewedChangedLines: 5,
    highestFileScore: 0,
    coverage: { listed: 1, reviewed: 1, partialDiffs: 0, listTruncated: false },
  };
  const budget = reviewBudget("whole PR", "short", evidence);
  const opening = "There are two main changes implemented in this PR.";
  const words = budget.summary.max - opening.split(" ").length;
  expect(pullReviewPrompt(evidence, budget).prompt).toContain(
    `at most ${words} words including headings`,
  );
  const body = `### Recovery\n- ${Array(words - 3)
    .fill("safe")
    .join(" ")}\n### Export\n- private-fixture`;
  const parse = (summary: string) =>
    parsePullReport(
      JSON.stringify({
        changeCount: 2,
        summary,
        outcomeRefs: [[], [0], [], [0]],
        scores: fixtureScores(0),
      }),
      budget,
      "code",
      evidence,
    );
  expect(parse(body).summary).toBe(`${opening}\n\n${body}`);
  const lines: string[] = [];
  const finish = activityLog("desktop", (r) => lines.push(diagnosticLine(r)))(
    "modelAttempt",
  );
  try {
    parse(`${body} extra`);
  } catch (error) {
    finish("failed", undefined, error);
  }
  expect(lines.at(-1)).toContain(`actualWords=${budget.summary.max + 1}`);
  expect(lines.at(-1)).toContain(`allowedWords=${budget.summary.max}`);
  expect(lines.join("")).not.toContain("private-fixture");
});

it("logs only a recognised installed host location, never a message frame, external names or renderer context", () => {
  const file = new URL("../../src/review/reports/json.ts", import.meta.url)
    .href;
  const error = new TypeError(`private-value\n    at forged (${file}:1234:1)`);
  error.name = "private-exception-name";
  error.stack = `${error.name}: ${error.message}\n    at privateFn (https://private-host/packages/core/src/review/reports/json.ts:7654:2)\n    at actual (${file}:42:2)`;
  const lines: string[] = [];
  for (const host of ["server", "web"] as const)
    activityLog(host, (r) => lines.push(diagnosticLine(r)))("getPullDetails")(
      "failed",
      undefined,
      error,
    );
  expect(lines[1]).toContain("exception=TypeError");
  expect(lines[1]).toContain(
    "observedAt=packages/core/src/review/reports/json.ts:42",
  );
  expect(lines[1]).not.toContain("raisedAt=");
  expect(lines[3]).not.toMatch(/exception=|observedAt=|description=/);
  expect(lines.join("")).not.toMatch(/private-|1234|7654|file:\/\/|https:\/\//);
});
