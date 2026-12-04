import { afterEach, expect, it, vi } from "vitest";
import type { PullReport } from "../../../src/contracts/reports";
import { reviewBudget } from "../../../src/contracts/review-options";
import type { PullEvidence } from "../../../src/review/overview/evidence";
import {
  type OverviewInput,
  parseOverviewNotes,
} from "../../../src/review/overview/groups";
import {
  ReviewError,
  ReviewFormatError,
} from "../../../src/review/reports/errors";
import { parsePullReport } from "../../../src/review/reports/parse";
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
function repository() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const url = new URL(String(address));
    if (url.pathname.endsWith("/files")) {
      const page = Number(url.searchParams.get("page"));
      return Response.json(
        paths.slice((page - 1) * 100, page * 100).map((filename) => ({
          filename,
          status: "modified",
          patch:
            filename === paths[0]
              ? `@@ -0,0 +1,950 @@\n${"+x\n".repeat(950)}`
              : "@@ -1 +1 @@\n-before\n+after",
        })),
        { headers: page < 5 ? { link: '<unused>; rel="next"' } : {} },
      );
    }
    if (url.pathname.endsWith("/commits")) return Response.json([]);
    if (url.pathname.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "Private PR title",
        head: { sha: "1".repeat(40) },
        base: { sha: "2".repeat(40) },
      });
    throw new Error("Unexpected repository read");
  });
}
const file = async (_: unknown, change: { path: string }) => ({
  level: "ok" as const,
  scores,
  findings: [],
  summary: summary(change.path),
});
const final = (evidence: PullEvidence): PullReport => ({
  scores,
  level: "ok",
  summary:
    evidence.groupOutcomes?.map((note) => note.summary).join("\n\n") ??
    "Direct evidence.",
});
afterEach(() => vi.restoreAllMocks());

it("carries all 500 full reviews and a change past character 200 through multiple bounded rounds", async () => {
  repository();
  const seen: string[] = [];
  const leafSizes: { count: number; bytes: number }[] = [];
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
        expect(Buffer.byteLength(JSON.stringify(e))).toBeLessThanOrEqual(
          32_000,
        );
        const report = final(e);
        const notes = e.groupOutcomes ?? [];
        const refs = notes.map((_, i) => [i]);
        const parse = (outcomeRefs: number[][]) =>
          parsePullReport(
            JSON.stringify({ summary: report.summary, scores, outcomeRefs }),
            reviewBudget("whole PR", "medium", e),
            e.profile,
            e,
          );
        expect(() =>
          parse(refs.map((r, i) => (i === refs.length - 1 ? [] : r))),
        ).toThrow(ReviewFormatError);
        return parse(refs);
      },
    },
    { ...request, signal: signal() },
  );
  expect(result.summary).toContain(unexpected);
  expect(seen.sort()).toEqual(paths);
  expect(leafSizes.some(({ count }) => count === 48)).toBe(true);
  expect(
    leafSizes.some(({ count, bytes }) => count < 48 && bytes > 24_000),
  ).toBe(true);
  expect(mergeCalls).toBeGreaterThan(0);
});

it.each(["failed", "cancelled"] as const)(
  "does not generate a final overview when a group is %s",
  async (outcome) => {
    repository();
    const controller = new AbortController();
    const overview = vi.fn();
    const run = summariseSelection(
      {
        summariseFile: file,
        async combineOverviewGroup() {
          if (outcome === "cancelled") controller.abort();
          throw new ReviewError("Cannot combine this group.");
        },
        summarisePull: overview,
      },
      { ...request, signal: controller.signal, execution: { concurrency: 1 } },
    );
    await expect(run).rejects.toThrow(
      outcome === "cancelled" ? /abort/i : /Cannot combine/,
    );
    expect(overview).not.toHaveBeenCalled();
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
