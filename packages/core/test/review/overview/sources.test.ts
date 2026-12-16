import { expect, it } from "vitest";
import { isOverviewSources } from "../../../src/contracts/overview-sources";
import { reviewBudget } from "../../../src/contracts/review-options";
import { parseOverviewNotes } from "../../../src/review/overview/groups";
import { synthesisePull } from "../../../src/review/overview/synthesis";
import {
  parseFileReport,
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

it("keeps ordered steps only for cited inputs and real changed hunks in the same section", async () => {
  const paths = ["private-worker.ts", "private-store.ts", "private-export.ts"];
  const first = "@@ -1 +1 @@";
  const second = "@@ -10,2 +10,0 @@";
  const result = await synthesisePull(
    details,
    paths.map((path) => ({
      path,
      status: "modified",
      patch: `${first} function worker\n-old\n+new\n${second}\n-old\n-more`,
      partial: false,
      review: { summary: "Updates the workflow.", scores, findings: [] },
    })),
    async (evidence) =>
      parsePullReport(
        JSON.stringify({
          changeCount: 2,
          summary,
          scores,
          outcomeRefs: [[0], [1], [2], [2]],
          sourceSteps: [
            [
              { input: 1, label: "Read the saved position", hunk: first },
              { input: 2, label: "Unrelated change", hunk: first },
              { input: 1, label: "Duplicate", hunk: first },
              { input: 0, label: "Restart the job" },
              { input: 1, label: "Stop clearing progress", hunk: second },
            ],
            [
              { input: 2, label: "Unseen block", hunk: "@@ -99 +99 @@" },
              { input: 2, label: "<script>private</script>" },
              { input: 9, label: "Invented file" },
            ],
          ],
        }),
        reviewBudget("whole PR"),
        "code",
        evidence,
      ),
    new AbortController().signal,
  );
  expect(result.sources?.sections).toEqual([
    {
      paths: paths.slice(0, 2),
      steps: [
        { path: paths[1], label: "Read the saved position", hunk: first },
        { path: paths[0], label: "Restart the job" },
        { path: paths[1], label: "Stop clearing progress", hunk: second },
      ],
    },
    { paths: [paths[2]] },
  ]);
  expect(isOverviewSources(result.sources, result.summary)).toBe(true);
});

const block = "@@ -40,3 +40,5 @@";
const patchWithContext = `@@ -2 +2 @@\n-old\n+other\n${block} function save\n keep\n-reset\n+preserve\n+notify\n+return\n end`;

it("resolves distinct steps in one block and drops unverified line precision", async () => {
  const path = "worker.ts";
  const result = await synthesisePull(
    details,
    [
      {
        path,
        status: "modified",
        patch: patchWithContext,
        partial: false,
        review: { summary: "Keep the draft.", scores, findings: [] },
      },
    ],
    async (evidence) =>
      parsePullReport(
        JSON.stringify({
          summary: "Keep the draft.",
          scores,
          changeCount: 1,
          outcomeRefs: [[0]],
          sourceSteps: [
            [
              { input: 0, label: "Stop resetting", line: "-41" },
              {
                input: 0,
                label: "Keep and notify",
                hunk: block,
                line: "+41:42",
              },
              { input: 0, label: "Unchanged context", line: "+40" },
              { input: 0, label: "Crosses context", line: "+43:44" },
              { input: 0, label: "Wrong block", hunk: block, line: "+2" },
            ],
          ],
        }),
        reviewBudget("whole PR"),
        "code",
        evidence,
      ),
    new AbortController().signal,
  );
  expect(result.sources?.sections[0].steps).toEqual([
    { path, label: "Stop resetting", hunk: block, line: "-41" },
    { path, label: "Keep and notify", hunk: block, line: "+41:42" },
    { path, label: "Wrong block", hunk: block },
  ]);
  expect(isOverviewSources(result.sources, result.summary)).toBe(true);
});

it("uses the file review's changed lines for summary-only evidence, but not for unrelated sections", async () => {
  const read = (sourceLine: string) =>
    parseFileReport(
      JSON.stringify({
        summary: "Keep the draft.",
        scores: 0,
        findings: [],
        sourceLine,
      }),
      reviewBudget("file"),
      patchWithContext,
    );
  expect(read("+40").sourceLine).toBeUndefined();
  const review = read("+41:42");
  expect(review.findings).toEqual([]);
  const files = ["draft.ts", "shared.ts"].map((path) => ({
    path,
    status: "modified",
    patch: patchWithContext,
    partial: false,
    review,
  }));
  const result = await synthesisePull(
    details,
    files,
    async (evidence) =>
      parsePullReport(
        JSON.stringify({
          summary,
          scores,
          changeCount: 2,
          outcomeRefs: [[0], [1], [1], [1]],
        }),
        reviewBudget("whole PR"),
        "code",
        {
          ...evidence,
          changes: [],
          groupOutcomes: files.map(({ path, review }) => ({
            path,
            summary: review.summary,
          })),
        },
      ),
    new AbortController().signal,
  );
  expect(result.sources?.sections[0].steps?.[0]).toMatchObject({
    path: "draft.ts",
    hunk: block,
    line: "+41:42",
  });
  expect(result.sources?.sections[0].steps?.[1].line).toBeUndefined();
  expect(result.sources?.sections[1].steps).toBeUndefined();
});

it("does not infer a block from an ambiguous, incomplete or sampled file citation", async () => {
  const patch = "@@ -4 +4 @@\n-old\n+new";
  const files = [
    { path: "multiple.ts", patch: `${patch}\n@@ -10 +10 @@\n-before\n+after` },
    { path: "partial.ts", patch, partial: true },
    { path: "excerpt.ts", patch, fullChangedLines: 50 },
    { path: "clipped.ts", patch: "@@ -4 +4,2 @@\n-old\n+new" },
  ];
  const report = await synthesisePull(
    details,
    files.map((file) => ({
      status: "modified",
      partial: false,
      ...file,
      review: { summary: "Restore the checkpoint.", scores, findings: [] },
    })),
    async (evidence) =>
      parsePullReport(
        JSON.stringify({
          summary: "Jobs resume.",
          scores,
          changeCount: 1,
          outcomeRefs: [[0, 1, 2, 3]],
        }),
        reviewBudget("whole PR"),
        "code",
        evidence,
      ),
    new AbortController().signal,
  );
  expect(report.sources?.sections).toEqual([
    { paths: files.map((file) => file.path) },
  ]);
});

it("rejects stored steps that escape their section or contain invalid labels or coordinates", () => {
  const step = { path: "worker.ts", label: "Resume the job" };
  for (const steps of [
    [{ ...step, path: "other.ts" }],
    [{ ...step, label: "multi\nline" }],
    [{ ...step, hunk: "@@ -0,0 +0,0 @@" }],
    [{ ...step, line: "+41" }],
    [{ ...step, hunk: block, line: "-43" }],
    [{ ...step, hunk: block, line: "+41:45" }],
    [{ ...step, hunk: block, line: "+41:40" }],
    [step, step],
    [null],
  ]) {
    expect(
      isOverviewSources(
        {
          revision,
          sections: [{ paths: [step.path], steps }],
        },
        "The job resumes.",
      ),
    ).toBe(false);
  }
});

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
