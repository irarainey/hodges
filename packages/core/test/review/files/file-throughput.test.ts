import { setImmediate } from "node:timers/promises";
import { afterEach, expect, it, vi } from "vitest";
import type { FileReport, PullAssessments } from "../../../src/contracts/api";
import { readFileChange } from "../../../src/diff/file-change";
import { changedDiffLines } from "../../../src/diff/lines";
import { summariseSelection } from "../../../src/review/selection";
import { fixtureScores } from "../../fixtures/risk-scores";

const request = {
  grant: { url: "https://github.com/example/throughput", auth: "github" },
  credentials: { mode: "github", token: "fixture" },
  number: 1,
  signal: new AbortController().signal,
} as const;
const report: FileReport = {
  level: "ok",
  scores: fixtureScores(0),
  summary: "Fixture.",
  findings: [],
};
function largeFile(filename: string, chunks: number) {
  const patch = Array.from(
    { length: chunks },
    (_, i) => `@@ -0,0 +${i + 1},1 @@\n+${"x".repeat(14_000)}`,
  ).join("\n");
  return { filename, status: "added", patch, additions: chunks, deletions: 0 };
}
const pr = {
  number: 1,
  title: "Test",
  head: { sha: "1".repeat(40) },
  base: { sha: "2".repeat(40) },
};
afterEach(() => vi.restoreAllMocks());

it("drains active chunks after cancellation without publishing a partial rating or starting another block", async () => {
  const controller = new AbortController();
  const target = largeFile("cancel.ts", 8);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const path = new URL(String(address)).pathname;
    if (path.endsWith("/1")) return Response.json(pr);
    if (path.endsWith("/commits")) return Response.json([]);
    if (path.endsWith("/files")) return Response.json([target]);
    throw Error("Unexpected provider read");
  });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const assess = vi.fn(async () => {
    await hold;
    return report;
  });
  const combine = vi.fn(),
    progress = vi.fn();
  const reviewing = summariseSelection(
    {
      summariseFile: assess,
      summarisePull: vi.fn(),
      combineFileSummaries: combine,
    },
    {
      ...request,
      signal: controller.signal,
      execution: { progress, concurrency: 2 },
    },
  );
  const rejected = expect(reviewing).rejects.toMatchObject({
    name: "AbortError",
  });
  try {
    await vi.waitFor(() => expect(assess).toHaveBeenCalledTimes(2));
  } finally {
    controller.abort();
    release();
  }
  await rejected;
  expect(assess).toHaveBeenCalledTimes(2);
  expect(combine).not.toHaveBeenCalled();
  expect(progress).not.toHaveBeenCalledWith(
    expect.objectContaining({ kind: "file-done" }),
  );
});

it.each([1, 8])(
  "bounds chunk and merge concurrency, keeps source order, and lists related files once (limit %i)",
  async (limit) => {
    const target = largeFile("target.ts", 8);
    const pages = [0, 0, 0];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const url = new URL(String(address));
      if (url.pathname.endsWith("/1")) return Response.json(pr);
      if (!url.pathname.endsWith("/files"))
        throw Error("Unexpected provider read");
      const page = Number(url.searchParams.get("page"));
      pages[page - 1]++;
      if (page === 3) return Response.json([target]);
      return Response.json(
        Array.from({ length: 100 }, (_, i) => ({
          filename: `small-${page}-${i}.ts`,
          status: "added",
          patch: "@@ -0,0 +1 @@\n+ok",
        })),
        { headers: { link: '<unused>; rel="next"' } },
      );
    });
    const { grant, credentials, signal } = request;
    const preview = await readFileChange(
      grant,
      credentials,
      1,
      target.filename,
      signal,
    );
    if (preview.kind !== "patch") throw Error("Expected a patch");
    pages.fill(0);
    let assessing = 0,
      peak = 0,
      merging = 0,
      mergePeak = 0,
      validated = 0;
    const progress: number[] = [];
    const result = await summariseSelection(
      {
        async summariseFile(_, change) {
          const lines = changedDiffLines(change.patch);
          const { line } = lines[0];
          if (change.findingCheck) {
            validated++;
            return {
              ...report,
              summary: lines.map((row) => row.line).join(","),
            };
          }
          peak = Math.max(peak, ++assessing);
          await setImmediate();
          if (line === 1) await setImmediate();
          assessing--;
          return {
            ...report,
            findings: [
              {
                area: "correctness",
                kind: "incorrect",
                side: "after",
                startLine: line,
                endLine: line,
                comment: "Check this fixture.",
              },
            ],
          };
        },
        async combineFileSummaries(_, _path, group) {
          mergePeak = Math.max(mergePeak, ++merging);
          await setImmediate();
          if (group[0] === "1") await setImmediate();
          merging--;
          return { summary: group.join(",") };
        },
        summarisePull: vi.fn(),
      },
      {
        ...request,
        selection: { path: target.filename, fingerprint: preview.fingerprint },
        execution: {
          concurrency: limit,
          progress(event) {
            if (event.kind === "file-start" && event.chunk)
              progress.push(event.chunk.completed);
          },
        },
      },
    );
    expect(result).toMatchObject({
      reviewedChunks: 3,
      summary: "1,2,3,4,5,6,7,8",
    });
    expect(progress).toEqual([0, 1, 2, 3]);
    expect([peak, mergePeak]).toEqual([Math.min(limit, 2), 1]);
    expect(validated).toBe(3);
    // Read each page once to locate the target, then once for related entries.
    expect(pages).toEqual([2, 2, 2]);
  },
);

it.each([
  { commit: false, changed: false },
  { commit: false, changed: true },
  { commit: true, changed: false },
])(
  "refills a shared GitHub page once and checks each file hash (commit: $commit, changed: $changed)",
  async ({ commit, changed }) => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      largeFile(`large-${i}.ts`, 2),
    );
    let reads = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/1")) return Response.json(pr);
      if (pathname.endsWith("/commits")) return Response.json([]);
      if (!pathname.endsWith(commit ? `/commits/${pr.head.sha}` : "/files"))
        throw Error("Unexpected provider read");
      reads++;
      const files = rows.map((row, i) =>
        changed && reads > 1 && i === 7
          ? { ...row, patch: row.patch.replace(/x$/u, "y") }
          : row,
      );
      return Response.json(
        commit
          ? { sha: pr.head.sha, commit: { message: "Change" }, files }
          : files,
      );
    });
    const engine: PullAssessments = {
      summariseFile: vi.fn(async () => report),
      summarisePull: vi.fn(async () => ({
        level: report.level,
        scores: report.scores,
        summary: report.summary,
      })),
      combineFileSummaries: async () => ({ summary: report.summary }),
    };
    const reviewing = summariseSelection(engine, {
      ...request,
      commit: commit ? pr.head.sha : undefined,
      execution: { concurrency: 2 },
    });
    if (changed) {
      await expect(reviewing).rejects.toThrow("diff changed");
      expect(engine.summarisePull).not.toHaveBeenCalled();
    } else {
      await expect(reviewing).resolves.toMatchObject({
        coverage: { reviewed: 8 },
      });
      expect(engine.summariseFile).toHaveBeenCalledTimes(8);
    }
    expect(reads).toBe(2); // Initial listing plus one full-page refill.
  },
);
