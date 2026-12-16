import { afterEach, expect, it, vi } from "vitest";
import { ReviewCache } from "../../../src/cache/review-cache";
import type { PullAssessments } from "../../../src/contracts/analysis-engine";
import { reviewBudget } from "../../../src/contracts/review-options";
import { ReviewSupersededError } from "../../../src/repository/errors";
import { overviewBatches } from "../../../src/review/overview/batches";
import {
  type OverviewInput,
  parseOverviewNotes,
} from "../../../src/review/overview/groups";
import { synthesisePull } from "../../../src/review/overview/synthesis";
import {
  ReviewError,
  ReviewFormatError,
} from "../../../src/review/reports/errors";
import { parsePullReport } from "../../../src/review/reports/parse";
import { SessionReviewSlots } from "../../../src/review/scheduler";
import { summariseSelection } from "../../../src/review/selection";
import { fixtureScores } from "../../fixtures/risk-scores";

const scores = fixtureScores(0);
const signal = () => new AbortController().signal;
const request = {
  grant: { url: "https://github.com/example/grouped", auth: "github" },
  credentials: { mode: "github", token: "private-fixture-token" },
  number: 1,
} as const;
const common =
  "The adapter passes a cancellation signal from the caller. ".repeat(5);
const unexpected =
  "Starting the application also migrates the saved workspace.";
const paths = Array.from(
  { length: 500 },
  (_, i) => `feature/${String(i).padStart(3, "0")}.ts`,
);
function summary(path: string) {
  return (
    common +
    (path >= paths[240]
      ? 'The adapter preserves the caller’s "処理中" status until the read finishes. '.repeat(
          16,
        )
      : "") +
    (path === paths.at(-1) ? unexpected : "Closing the view stops the read.")
  );
}
function repository(files = paths) {
  const state = { head: "1".repeat(40), edited: "" };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const url = new URL(String(address));
    if (url.pathname.endsWith("/files")) {
      const page = Number(url.searchParams.get("page"));
      return Response.json(
        files.slice((page - 1) * 100, page * 100).map((filename) => ({
          filename,
          status: "modified",
          patch:
            filename === paths[0]
              ? `@@ -0,0 +1,950 @@\n${"+x\n".repeat(950)}`
              : `@@ -1 +1 @@\n-before\n+${filename === state.edited ? "later" : "after"}`,
        })),
        {
          headers:
            page * 100 < files.length ? { link: '<unused>; rel="next"' } : {},
        },
      );
    }
    if (url.pathname.endsWith("/commits")) return Response.json([]);
    if (url.pathname.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "Private PR title",
        head: { sha: state.head },
        base: { sha: "2".repeat(40) },
      });
    throw new Error("Unexpected repository read");
  });
  return state;
}
const file = async (_: unknown, change: { path: string }) => ({
  level: "ok" as const,
  scores,
  findings: [],
  summary: summary(change.path),
});
afterEach(() => vi.restoreAllMocks());

it("stops a superseded comparison before sending grouped evidence to a model", async () => {
  const state = repository(paths.slice(1, 100));
  const combine = vi.fn(),
    write = vi.fn();
  await expect(
    summariseSelection(
      {
        summariseFile: async (_, change) => ({
          ...(await file(_, change)),
          summary: common.repeat(3),
        }),
        combineOverviewGroup: combine,
        summarisePull: write,
      },
      {
        ...request,
        signal: signal(),
        execution: {
          progress(event) {
            if (event.kind === "synthesis") state.head = "2".repeat(40);
          },
        },
      },
    ),
  ).rejects.toBeInstanceOf(ReviewSupersededError);
  expect(combine).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it("reuses exact validated groups after a late push, but never the final overview or a different model or guidance", async () => {
  const files = paths.slice(1, 100);
  const state = repository(files);
  const cache = new ReviewCache();
  const combine = vi.fn<NonNullable<PullAssessments["combineOverviewGroup"]>>(
    async (_, inputs) =>
      parseOverviewNotes(
        JSON.stringify({
          outcomes: [
            { summary: "Reads can stop.", inputs: inputs.map((_, i) => i) },
          ],
        }),
        inputs,
      ),
  );
  const write = vi.fn<PullAssessments["summarisePull"]>(async (_, evidence) =>
    parsePullReport(
      JSON.stringify({
        changeCount: 1,
        scores,
        summary: "Reads can stop.",
        outcomeRefs: [
          (evidence.groupOutcomes ?? evidence.changes).map((_, i) => i),
        ],
      }),
      reviewBudget("whole PR"),
      evidence.profile,
      evidence,
    ),
  );
  write.mockImplementationOnce(async () => {
    state.head = "2".repeat(40);
    state.edited = files[0];
    return { scores, summary: "Old result.", level: "ok" };
  });
  const engine: PullAssessments = {
    summariseFile: async (_, change) => ({
      scores,
      findings: [],
      level: "ok",
      summary:
        common.repeat(3) +
        (change.patch.endsWith("later") ? "Later." : "After."),
    }),
    combineOverviewGroup: combine,
    summarisePull: write,
  };
  const run = (model: string, repository = "") =>
    summariseSelection(engine, {
      ...request,
      signal: signal(),
      cache,
      model,
      guidance: { repository },
    });
  await expect(run("first-model")).rejects.toBeInstanceOf(
    ReviewSupersededError,
  );
  const coldCalls = combine.mock.calls.length;
  expect(coldCalls).toBeGreaterThan(1);
  combine.mockClear();
  await expect(run("first-model")).resolves.toMatchObject({
    headCommit: state.head,
    summary: "Reads can stop.",
    sources: { sections: [{ paths: files }] },
  });
  expect(combine).toHaveBeenCalledOnce();
  expect(
    combine.mock.calls[0][1].some((input) => input.summary.endsWith("Later.")),
  ).toBe(true);
  expect(write).toHaveBeenCalledTimes(2);
  for (const [model, guidance] of [
    ["other-model", ""],
    ["other-model", "private-guidance"],
  ]) {
    combine.mockClear();
    await run(model, guidance);
    expect(combine).toHaveBeenCalledTimes(coldCalls);
  }
});

it("balances a 132-file overview without adding a model call or changing its input order", () => {
  const reviews = paths.slice(0, 132).map((path) => ({
    path,
    summary: "The updated handler keeps the last successful result.",
  }));
  const groups = overviewBatches(reviews);
  expect(groups.map((group) => group.length)).toEqual([44, 44, 44]);
  expect(groups.flat()).toEqual(reviews);

  // The byte cap, not just file count, must hold for uneven escaped UTF-8 input.
  reviews[35].summary = '"界'.repeat(8000);
  const uneven = overviewBatches(reviews);
  expect(uneven.flat()).toEqual(reviews);
  expect(
    uneven.every(
      (group) =>
        group.length <= 48 &&
        Buffer.byteLength(JSON.stringify(group)) <= 48_000,
    ),
  ).toBe(true);
});

it("sends both sides of a possible move to their groups even when they sort into different batches", async () => {
  const review = { scores, summary: common.repeat(3), findings: [] };
  const changes = paths.slice(0, 60).map((path) => ({
    path,
    status: "modified",
    partial: false,
    patch: "+retry",
    review,
  }));
  const first = {
    ...changes[0],
    status: "delete",
    patch: "@@ -1 +0,0 @@\n-retry()",
  };
  const last = {
    ...changes[59],
    status: "add",
    patch: "@@ -0,0 +1 @@\n+retry()",
  };
  const groups: OverviewInput[][] = [];
  await synthesisePull(
    {
      title: "",
      description: "",
      commits: { items: [], truncated: false },
      files: { items: [], truncated: false },
    },
    [first, ...changes.slice(1, -1), last],
    async (evidence) => {
      expect(evidence.coverage.digest?.omittedFileDetails).toBeGreaterThan(0);
      expect(evidence.pathChanges?.matchingTextPairs).toBe(1);
      return { scores, summary: common, level: "ok" };
    },
    signal(),
    "branch",
    0,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      slots: new SessionReviewSlots(),
      async combine(inputs) {
        groups.push(inputs);
        return [{ path: inputs[0].path, summary: common }];
      },
    },
  );
  const batch = (path: string) =>
    groups.find((group) => group.some((item) => item.path === path));
  expect(batch(first.path)).not.toBe(batch(last.path));
  for (const [file, other] of [
    [first, last],
    [last, first],
  ])
    expect(batch(file.path)).toContainEqual(
      expect.objectContaining({
        path: file.path,
        matchingTextPath: other.path,
        summary: review.summary,
      }),
    );
});

it("carries an already validated group through a merge without sending it to the model again", async () => {
  const changes = paths.slice(0, 193).map((path) => ({
    path,
    status: "modified",
    partial: false,
    patch: "+retry",
    review: { scores, summary: common, findings: [] },
  }));
  const leafPaths: string[] = [];
  const merges: number[] = [];
  await synthesisePull(
    {
      title: "",
      description: "",
      commits: { items: [], truncated: false },
      files: { items: [], truncated: false },
    },
    changes,
    async (evidence) => {
      expect(evidence.groupOutcomes?.map((note) => note.path)).toEqual([
        leafPaths[0],
        leafPaths[4],
      ]);
      return { scores, summary: common, level: "ok" };
    },
    signal(),
    "whole PR",
    0,
    undefined,
    undefined,
    undefined,
    undefined,
    {
      slots: new SessionReviewSlots(),
      async combine(inputs) {
        const path = inputs[0].path;
        if ("severity" in inputs[0]) {
          leafPaths.push(path);
          return [{ path, summary: common.repeat(11) }];
        }
        merges.push(inputs.length);
        return [{ path, summary: common }];
      },
    },
  );
  expect(leafPaths).toHaveLength(5);
  expect(merges).toEqual([4]);
});

it.each(["patches", "digest"] as const)(
  "requires even the lone low-risk change to be accounted for when all reviews fit as %s",
  async (shape) => {
    const shared = "Closing the view now cancels the read.";
    const files = Array.from({ length: 8 }, (_, i) => ({
      path: i === 7 ? "upgrade.ts" : `view-${i}.ts`,
      status: "modified",
      patch: shape === "patches" ? "+cancel" : "x".repeat(5000),
      partial: false,
      review: { summary: i === 7 ? unexpected : shared, scores, findings: [] },
    }));
    const report = await synthesisePull(
      {
        title: "",
        description: "",
        commits: { items: [], truncated: false },
        files: { items: [], truncated: false },
      },
      [
        files[0],
        { path: "missing.ts", status: "added", unavailable: "No patch." },
        ...files.slice(1),
      ],
      async (e) => {
        expect(e.groupOutcomes).toBeUndefined();
        expect(Boolean(e.coverage.digest)).toBe(shape === "digest");
        const related = e.changes.flatMap(({ path }, i) =>
          path.startsWith("view-") ? [i] : [],
        );
        const migration = e.changes.findIndex(
          ({ path }) => path === "upgrade.ts",
        );
        const parse = (summary: string, outcomeRefs?: number[][]) =>
          parsePullReport(
            JSON.stringify({ changeCount: 2, summary, scores, outcomeRefs }),
            reviewBudget("whole PR", "short", e),
            e.profile,
            e,
          );
        expect(() => parse(shared)).toThrow(ReviewFormatError);
        expect(() => parse(shared, [related])).toThrow(ReviewFormatError);
        const summary = `### Reads stop on close\n${shared}\n### Workspaces migrate on startup\n${unexpected}`;
        expect(() => parse(summary, [[...related, migration]])).toThrow(
          ReviewFormatError,
        );
        return parse(summary, [related, related, [migration], [migration]]);
      },
      signal(),
    );
    expect(report.summary).toContain(unexpected);
    expect(report).not.toHaveProperty("outcomeRefs");
  },
);

it("carries all 500 full reviews and a change past character 200 through multiple bounded rounds", async () => {
  repository();
  const seen: string[] = [];
  const leafSizes: { count: number; bytes: number }[] = [];
  const groups: (number | "writing" | undefined)[] = [];
  let mergeCalls = 0;
  const result = await summariseSelection(
    {
      summariseFile: file,
      combineFileSummaries: async (_, path) => ({ summary: summary(path) }),
      async combineOverviewGroup(_, inputs) {
        const bytes = Buffer.byteLength(JSON.stringify(inputs));
        expect(bytes).toBeLessThanOrEqual(48_000);
        const leaf = "severity" in inputs[0];
        if (leaf) {
          expect(inputs.length).toBeLessThanOrEqual(48);
          leafSizes.push({ count: inputs.length, bytes });
          for (const input of inputs) {
            expect(input.summary).toBe(summary(input.path));
            seen.push(input.path);
          }
        } else mergeCalls++;
        const rare = inputs.findIndex((i) => i.summary.includes(unexpected));
        // Verbose first-round notes force a second reduction before synthesis.
        const outcomes = [
          {
            summary: leaf
              ? common.repeat(4)
              : "The adapters now share cancellation.",
            inputs: inputs.map((_, i) => i),
          },
        ];
        if (rare >= 0) outcomes.push({ summary: unexpected, inputs: [rare] });
        return parseOverviewNotes(JSON.stringify({ outcomes }), inputs);
      },
      async summarisePull(_, e) {
        expect(e.coverage).toMatchObject({ reviewed: 500, groupedFiles: 500 });
        expect(e.reviewedChangedLines).toBe(499 * 2 + 950);
        expect(e.groupOutcomes).toContainEqual({
          path: paths.at(-1),
          summary: unexpected,
        });
        expect(e).not.toHaveProperty("title");
        expect(e).not.toHaveProperty("walkthroughPatches");
        expect(e).not.toHaveProperty("comparison");
        expect(Buffer.byteLength(JSON.stringify(e.changes))).toBeLessThan(
          6_010,
        );
        expect(Buffer.byteLength(JSON.stringify(e))).toBeLessThanOrEqual(
          32_000,
        );
        const notes = e.groupOutcomes ?? [];
        const cancellation = notes.flatMap((note, i) =>
          note.summary.includes("cancellation") ? [i] : [],
        );
        const migration = notes.findIndex(
          (note) => note.summary === unexpected,
        );
        expect(cancellation.length).toBeGreaterThan(1);
        // The startup migration was in the last batch, but can lead the overview.
        const summary = `### Workspaces migrate on startup\n${unexpected}\n### Reads stop on close\nClosing the view stops pending reads.`;
        const parse = (outcomeRefs: number[][]) =>
          parsePullReport(
            JSON.stringify({ changeCount: 2, summary, scores, outcomeRefs }),
            reviewBudget("whole PR", "medium", e),
            e.profile,
            e,
          );
        expect(() => parse([cancellation, []])).toThrow(ReviewFormatError);
        return parse([[migration], [migration], cancellation, cancellation]);
      },
    },
    {
      ...request,
      signal: signal(),
      execution: {
        progress: async (event) => {
          if (event.kind === "synthesis")
            groups.push(event.writing ? "writing" : event.groups?.completed);
        },
      },
    },
  );
  expect(result.summary.split("\n").slice(0, 3)).toEqual([
    "There are two main changes implemented in this PR.",
    "",
    "### Workspaces migrate on startup",
  ]);
  expect(seen.sort()).toEqual(paths);
  expect.assert("sources" in result && result.sources);
  const [migration, adapters] = result.sources.sections;
  expect(migration.paths).toEqual([paths.at(-1)]);
  expect(migration.steps?.[0]).toMatchObject({
    path: paths.at(-1),
    hunk: "@@ -1 +1 @@",
  });
  expect(adapters.paths).toEqual(paths);
  expect(adapters.steps?.[0].hunk).toBeUndefined();
  expect(adapters.steps?.[1].hunk).toBe("@@ -1 +1 @@");
  expect(leafSizes.some(({ count }) => count === 48)).toBe(true);
  expect(
    leafSizes.some(({ count, bytes }) => count < 48 && bytes > 24_000),
  ).toBe(true);
  expect(mergeCalls).toBeGreaterThan(0);
  expect(groups).toEqual([
    undefined,
    ...Array.from({ length: leafSizes.length + 1 }, (_, i) => i),
    "writing",
  ]);
});

it.each(["failed", "cancelled"] as const)(
  "does not generate a final overview when a group is %s",
  async (outcome) => {
    repository();
    const controller = new AbortController();
    const overview = vi.fn();
    const metrics = vi.fn();
    const run = summariseSelection(
      {
        summariseFile: file,
        async combineOverviewGroup() {
          if (outcome === "cancelled") controller.abort();
          throw new ReviewError("Cannot combine this group.");
        },
        summarisePull: overview,
      },
      {
        ...request,
        signal: controller.signal,
        execution: { concurrency: 1, metrics },
      },
    );
    await expect(run).rejects.toThrow(
      outcome === "cancelled" ? /abort/i : /Cannot combine/,
    );
    expect(overview).not.toHaveBeenCalled();
    const counts = metrics.mock.calls[0][0];
    expect(counts.overviewGroupMs).toBeGreaterThanOrEqual(0);
    expect(counts).not.toHaveProperty("overviewWriteMs");
  },
);

it("rejects a group that skips a file, cites an unknown file or exceeds the merge budget", () => {
  const inputs: OverviewInput[] = [
    { path: "a.ts", summary: "A" },
    { path: "b.ts", summary: "B" },
  ];
  for (const [ids, text] of [
    [[0], "Missing B."],
    [[0, 1, 2], "Unknown source."],
    [[0, 1], "界".repeat(2000)],
  ] as const) {
    expect(() =>
      parseOverviewNotes(
        JSON.stringify({ outcomes: [{ inputs: ids, summary: text }] }),
        inputs,
      ),
    ).toThrow(ReviewFormatError);
  }
});
