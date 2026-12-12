import { expect, it } from "vitest";
import { ReviewCache } from "../../../src/cache/review-cache";
import { SqliteStore } from "../../../src/cache/sqlite-store";
import { reviewBudget } from "../../../src/contracts/review-options";
import type { PullDetails } from "../../../src/pulls/context";
import {
  type ChangeEvidence,
  maxPullEvidenceBytes,
  type PullEvidence,
  synthesisePull,
} from "../../../src/review/overview/synthesis";
import { parsePullReport } from "../../../src/review/reports/parse";
import { fixtureScores } from "../../fixtures/risk-scores";

const head = "b".repeat(40);
const revision = JSON.stringify([head, "a".repeat(40)]);
const scores = fixtureScores(0);
const summary = "A failed save preserves the draft.";
const file = (path: string, patch: string): ChangeEvidence => ({
  path,
  status: "modified",
  patch,
  partial: false,
  review: { summary, scores, findings: [], findingCheck: "related" },
});
const changes = [
  file(
    "editor.ts",
    "@@ -18,3 +21,3 @@\n trySave()\n-clearDraft()\n+clearIfSaved()\n return",
  ),
  file("editor.test.ts", "@@ -2,0 +3 @@\n+expectDraftToRemain()"),
];
const details: PullDetails = {
  headCommit: head,
  revision,
  title: "",
  description: "",
  files: { items: changes, truncated: false },
  commits: { items: [], truncated: false },
};
const steps = [
  {
    title: "Start the save",
    explanation: "The editor still delegates saving.",
    path: "editor.ts",
    line: 21,
    side: "context",
  },
  {
    title: "Keep the failed draft",
    explanation: "Only a successful save clears the draft.",
    path: "editor.ts",
    line: 22,
    side: "after",
  },
  {
    title: "Read the assertion",
    explanation: "The test checks the draft after failure.",
    path: "editor.test.ts",
    line: 3,
    side: "after",
  },
];
const gap = "The assertion doesn't cover reopening the editor.";
const model = (e: PullEvidence, walkthrough: unknown) =>
  parsePullReport(
    JSON.stringify({ changeCount: 1, summary, scores, walkthrough }),
    reviewBudget("whole PR"),
    "code",
    e,
  );

it("saves only verified cross-file locations with the reviewed comparison, including unchanged context", async () => {
  const report = await synthesisePull(
    details,
    changes,
    async (e) => model(e, { steps, gap }),
    new AbortController().signal,
  );
  expect(report.walkthrough).toEqual({ steps, gap, head, revision });
  const db = new SqliteStore(":memory:");
  try {
    const store = db.scope("private-workspace");
    const repo = "https://github.com/example/private";
    new ReviewCache(store).beginPull(repo, 7, details).savePull(report);
    const restored = new ReviewCache(store).restore(repo, 7, details).cached
      ?.pull;
    expect(restored?.walkthrough).toEqual(report.walkthrough);
    expect(JSON.stringify(restored)).not.toContain("clearIfSaved()");
  } finally {
    db.close();
  }
});

it("preserves the overview rather than inventing a route through missing or mismatched evidence", async () => {
  await synthesisePull(
    details,
    changes,
    async (e) => {
      for (const bad of [
        [steps[0]],
        [steps[1], steps[1]],
        [steps[0], steps[1]],
        [{ ...steps[0], side: "after" }, steps[2]],
        [{ ...steps[0], path: "missing.ts" }, steps[2]],
        [steps[1], { ...steps[2], line: 50 }],
        [steps[1], { ...steps[2], explanation: "```untrusted code```" }],
        [steps[1], { ...steps[2], path: "../outside" }],
        steps.map((s) => ({ ...s, explanation: summary })),
      ]) {
        expect(model(e, { steps: bad })).toEqual({
          changeCount: 1,
          summary,
          scores,
          level: "ok",
        });
      }
      return model(e, null);
    },
    new AbortController().signal,
  );
  const unpinned = await synthesisePull(
    { ...details, revision: JSON.stringify([head, null]) },
    changes,
    async (e) => model(e, { steps }),
    new AbortController().signal,
  );
  expect(unpinned.walkthrough).toBeUndefined();
});

it("keeps optional overview associations through saving, without confusing blank lines or child bullets with source lines", async () => {
  const summary =
    "Failed saves now keep the draft instead of clearing it.\n\n- Users can retry without losing their work.\n  - Reopening the editor was not checked.";
  const linked = steps.map((step, i) => ({
    ...step,
    summaryLine: i === 2 ? 2 : 1,
  }));
  const report = await synthesisePull(
    details,
    changes,
    async (e) => {
      const parse = (summaryLine: unknown, multiple = false) =>
        parsePullReport(
          JSON.stringify({
            changeCount: multiple ? 2 : 1,
            summary: multiple
              ? "- Failed saves keep the draft.\n  - Reopening the editor was not checked.\n- Jobs can be scheduled."
              : summary,
            scores,
            walkthrough: {
              steps: [{ ...linked[0], summaryLine }, ...linked.slice(1)],
              gap,
            },
          }),
          reviewBudget("whole PR"),
          "code",
          e,
        );
      for (const invalid of [-1, 0.5, 3, "1", null])
        expect(parse(invalid).walkthrough).toBeUndefined();
      expect(parse(0).walkthrough?.steps[0].summaryLine).toBe(0);
      expect(
        parse(0, true).walkthrough?.steps.map((s) => s.summaryLine),
      ).toEqual([1, 2, 3]);
      expect(parse(3, true).walkthrough).toBeUndefined();
      return parse(1);
    },
    new AbortController().signal,
  );
  expect(report.walkthrough?.steps).toEqual(linked);
  const db = new SqliteStore(":memory:");
  try {
    const cache = new ReviewCache(db.scope("private-workspace"));
    cache
      .beginPull("https://github.com/example/private", 7, details)
      .savePull(report);
    expect(
      cache.restore("https://github.com/example/private", 7, details).cached
        ?.pull,
    ).toEqual(report);
  } finally {
    db.close();
  }
});

it("can anchor a digest using only the bounded hunks actually sent to the model", async () => {
  const big = [
    file(
      "editor.ts",
      "@@ -18,3 +21,3 @@\n trySave()\n-clearDraft()\n+clearIfSaved()\n return\n@@ -200 +200 @@\n-old\n+" +
        "x".repeat(35_000),
    ),
    changes[1],
  ];
  const report = await synthesisePull(
    details,
    big,
    async (e) => {
      expect(e.coverage.digest).toBeDefined();
      expect(Buffer.byteLength(JSON.stringify(e))).toBeLessThanOrEqual(
        maxPullEvidenceBytes,
      );
      expect(
        model(e, { steps: [{ ...steps[1], line: 200 }, steps[2]] }).walkthrough,
      ).toBeUndefined();
      return model(e, { steps });
    },
    new AbortController().signal,
  );
  expect(report.walkthrough?.steps).toEqual(steps);
});

it("links an unchanged dependency only when its inspected source and a complete listing establish the location", async () => {
  const related = new Map([
    [
      "editor.ts",
      [
        {
          path: "save.ts",
          text: "persistDraft()\nreturn result",
          partial: false,
        },
        { path: "clipped.ts", text: "unknown line offset", partial: true },
        { path: "old-name.ts", text: "renamed away", partial: false },
      ],
    ],
  ]);
  const withSource = [
    { ...steps[0], path: "save.ts", side: "unchanged", line: 2 },
    steps[1],
  ];
  for (const truncated of [true, false]) {
    const report = await synthesisePull(
      {
        ...details,
        files: {
          items: [
            {
              path: "new-name.ts",
              previousPath: "old-name.ts",
              status: "renamed",
            },
            ...changes,
          ],
          truncated,
        },
      },
      changes,
      async (e) => {
        expect(e.unchangedSources?.map((s) => s.path)).toEqual(
          truncated ? undefined : ["save.ts"],
        );
        expect(
          model(e, { steps: [{ ...withSource[0], line: 3 }, steps[1]] })
            .walkthrough,
        ).toBeUndefined();
        return model(e, { steps: withSource });
      },
      new AbortController().signal,
      "whole PR",
      0,
      undefined,
      undefined,
      related,
    );
    expect(report.walkthrough?.steps).toEqual(
      truncated ? undefined : withSource,
    );
  }
});
