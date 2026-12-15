import { expect, it } from "vitest";
import { isOverviewSources } from "../../../src/contracts/overview-sources";
import { reviewBudget } from "../../../src/contracts/review-options";
import { parseOverviewNotes } from "../../../src/review/overview/groups";
import { synthesisePull } from "../../../src/review/overview/synthesis";
import {
  parsePullReport,
  ReviewFormatError,
} from "../../../src/review/reports/parse";
import { fixtureScores } from "../../fixtures/risk-scores";

const scores = fixtureScores(0);
const revision = "private-comparison";
const summary =
  "### Jobs resume after a restart\nWorkers restore their checkpoints.\n### Operators can export drafts\nThe export includes saved drafts.";
const details = {
  revision,
  title: "",
  description: "",
  files: { items: [], truncated: false },
  commits: { items: [], truncated: false },
};

it("links each section to its reviewed files even on a small PR and after an opening is copied", async () => {
  const paths = [
    "private-worker.ts",
    "private-checkpoint.ts",
    "private-export.ts",
  ];
  const result = await synthesisePull(
    details,
    paths.map((path) => ({
      path,
      status: "modified",
      patch: "+new",
      partial: false,
      review: { summary: "Updates the workflow.", scores, findings: [] },
    })),
    async (evidence) => {
      const read = (text: string, outcomeRefs?: number[][]) =>
        parsePullReport(
          JSON.stringify({
            changeCount: 2,
            summary: text,
            scores,
            outcomeRefs,
          }),
          reviewBudget("whole PR"),
          "code",
          evidence,
        );
      expect(() => read(summary)).toThrow(ReviewFormatError);
      expect(() => read(summary, [[0, 1, 2], [0], [], []])).toThrow(
        ReviewFormatError,
      );
      const report = read(summary, [[0], [1], [2], [2]]);
      expect(read(report.summary, [[], [0], [1], [2], [2]])).toEqual(report);
      expect(() => read(report.summary, [[1], [0], [], [2], [2]])).toThrow(
        ReviewFormatError,
      );
      return report;
    },
    new AbortController().signal,
  );
  expect(result.sources).toEqual({
    revision,
    sections: [{ paths: paths.slice(0, 2) }, { paths: paths.slice(2) }],
  });
  expect(isOverviewSources(result.sources, result.summary)).toBe(true);
});

it("keeps sources for the opening effect separate from its supporting topics", async () => {
  const paths = ["private\tworker\njob.ts", "checkpoint.ts", "restore.ts"];
  const result = await synthesisePull(
    details,
    paths.map((path) => ({
      path,
      status: "modified",
      patch: "+new",
      partial: false,
      review: { summary: "Updates job recovery.", scores, findings: [] },
    })),
    async (evidence) =>
      parsePullReport(
        JSON.stringify({
          changeCount: 1,
          summary:
            "Jobs resume after a restart.\n\n### Saving progress\nWorkers write checkpoints.\n\n### Restoring progress\nWorkers reload checkpoints.",
          scores,
          outcomeRefs: [[0], [], [1], [2], []],
        }),
        reviewBudget("whole PR"),
        "code",
        evidence,
      ),
    new AbortController().signal,
  );
  expect(result.sources).toEqual({
    revision,
    sections: paths.map((path) => ({ paths: [path] })),
  });
  expect(isOverviewSources(result.sources, result.summary)).toBe(true);
});

it("keeps all file provenance through nested groups without sending the membership back to the model", () => {
  const paths = ["private-handler.ts", "private-test.ts", "private-export.ts"];
  const inputs = paths.map((path) => ({
    path,
    summary: "Changes the workflow.",
  }));
  const leaves = parseOverviewNotes(
    JSON.stringify({
      outcomes: [
        { summary: "Jobs resume.", inputs: [0, 1] },
        { summary: "Drafts can be exported.", inputs: [2] },
      ],
    }),
    inputs,
  );
  const merged = parseOverviewNotes(
    JSON.stringify({
      outcomes: [
        { summary: "Jobs resume with exports available.", inputs: [0, 1] },
        { summary: "Recovery is checked.", inputs: [0] },
      ],
    }),
    leaves,
  );
  expect(JSON.stringify(merged)).not.toContain(paths[1]);
  const evidence = {
    revision,
    scope: "whole PR" as const,
    profile: "code" as const,
    partial: true,
    reviewedChangedLines: 3,
    highestFileScore: 0 as const,
    changes: [],
    groupOutcomes: merged,
    coverage: { listed: 3, reviewed: 3, partialDiffs: 0, listTruncated: false },
  };
  const result = parsePullReport(
    JSON.stringify({
      changeCount: 1,
      summary: "Jobs resume with exports available.\nRecovery is checked.",
      scores,
      outcomeRefs: [[0], [1]],
    }),
    reviewBudget("whole PR"),
    "code",
    evidence,
  );
  expect(result.sources).toEqual({ revision, sections: [{ paths }] });
});

it("resolves a shortened digest path to the exact renamed or removed file", async () => {
  const path = `${"private-directory/".repeat(15)}removed.ts`;
  const result = await synthesisePull(
    details,
    [
      {
        path,
        previousPath: "private-old.ts",
        status: "renamed",
        patch: "+x".repeat(20_000),
        partial: false,
        review: {
          summary: "Jobs resume after a restart.",
          scores,
          findings: [],
        },
      },
    ],
    async (evidence) => {
      expect(evidence.changes[0].path).not.toBe(path);
      return parsePullReport(
        JSON.stringify({
          changeCount: 1,
          summary: "Jobs resume after a restart.",
          scores,
          outcomeRefs: [[0]],
        }),
        reviewBudget("whole PR"),
        "code",
        evidence,
      );
    },
    new AbortController().signal,
  );
  expect(result.sources?.sections).toEqual([{ paths: [path] }]);
});
