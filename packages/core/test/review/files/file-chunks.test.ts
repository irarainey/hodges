import { applyPatch } from "diff";
import { expect, it, vi } from "vitest";
import { ReviewCache } from "../../../src/cache/review-cache";
import type {
  FileReport,
  PullAssessments,
  ReviewProgress,
} from "../../../src/contracts/api";
import { changedDiffLines } from "../../../src/diff/lines";
import { streamedPatch } from "../../../src/diff/streamed-patch";
import { fileChunks, fileReviewParts } from "../../../src/review/files/chunks";
import { ReviewError } from "../../../src/review/reports/parse";
import { summariseSelection } from "../../../src/review/selection";
import { fixtureScores } from "../../fixtures/risk-scores";

it("streams a complete replayable diff across unaligned windows and identifies binary input", async () => {
  const rows = Array.from({ length: 5000 }, (_, i) => `line ${i}\n`);
  const old = rows.join("");
  rows.splice(766, 0, "added before a boundary\n");
  rows.splice(1555, 2);
  rows[4888] = "changed near the end\n";
  rows.push("last line without newline");
  const after = rows.join("");
  const signal = new AbortController().signal;
  const result = await streamedPatch(
    { open: async () => new Response(old) },
    { open: async () => new Response(after) },
    signal,
  );
  if (!result.patch) throw Error(result.reason);
  expect(applyPatch(old, result.patch)).toBe(after);
  expect(fileChunks(result.patch).length).toBeGreaterThan(0);
  await expect(
    streamedPatch(
      "",
      { open: async () => new Response("binary\0text") },
      signal,
    ),
  ).resolves.toMatchObject({ reason: expect.stringMatching(/binary/i) });
});

it("preserves every signed coordinate and every Unicode fragment across chunk boundaries", () => {
  const long = "🍃".repeat(18_000);
  const patch = `@@ -4,2 +4,2 @@\n context\n-old\n+${long}\n\\ No newline at end of file\n@@ -200,0 +201,1800 @@\n${"+added\n".repeat(1800)}`;
  const parts = fileChunks(patch);
  const fragments = parts.filter((p) => p.segment);
  expect(fragments.map((p) => p.patch.split("\n")[1].slice(1)).join("")).toBe(
    long,
  );
  let end = 0;
  for (const p of fragments) {
    expect(p.segment).toEqual({ offset: end, length: long.length });
    end += p.patch.split("\n")[1].length - 1;
    expect(changedDiffLines(p.patch)[0]).toMatchObject({
      side: "after",
      line: 5,
    });
  }
  const coords = (text: string) =>
    changedDiffLines(text).map((row) => `${row.side}:${row.line}`);
  expect(
    parts.filter((p) => !p.segment).flatMap((p) => coords(p.patch)),
  ).toEqual(coords(patch).filter((r) => r !== "after:5"));
  for (const p of parts) {
    expect(Buffer.byteLength(p.patch)).toBeLessThanOrEqual(48_000);
    expect(p.patch.split("\n").length).toBeLessThanOrEqual(1_600);
  }
  expect(() => fileChunks("@@ -0,0 +1,2 @@\n+missing second line")).toThrow(
    "complete diff",
  );
});

it("keeps a full block together at either limit and splits the first row or byte over it", () => {
  const rows = (n: number) =>
    `@@ -0,0 +1,${n} @@\n${Array(n).fill("+x").join("\n")}`;
  expect(fileChunks(rows(1599))).toEqual([{ patch: rows(1599) }]);
  const byLine = fileChunks(rows(1600));
  expect(byLine.map((p) => changedDiffLines(p.patch).length)).toEqual([
    1599, 1,
  ]);

  const header = "@@ -0,0 +1,1 @@\n+";
  const marker = "\n\\ No newline at end of file";
  const content = "a".repeat(48_000 - header.length - marker.length);
  const exact = header + content + marker;
  expect(fileChunks(exact)).toEqual([{ patch: exact }]);
  const byByte = fileChunks(`${header}${content}b${marker}`);
  expect(byByte).toHaveLength(2);
  expect(byByte.every((p) => Buffer.byteLength(p.patch) <= 48_000)).toBe(true);
  expect(byByte.at(-1)?.patch).toMatch(/b\n\\ No newline at end of file$/);
});

it("chunks a multibyte patch that fits the preview's character limit but exceeds the byte limit", () => {
  const text = "界".repeat(17_000);
  const parts = fileReviewParts({
    kind: "patch",
    path: "wide.txt",
    status: "added",
    partial: false,
    fingerprint: "wide",
    patch: `@@ -0,0 +1 @@\n+${text}`,
  });
  expect(parts).toHaveLength(2);
  expect(parts.every((p) => Buffer.byteLength(p.patch) <= 48_000)).toBe(true);
  expect(parts.map((p) => p.patch.split("\n")[1].slice(1)).join("")).toBe(text);
});

it("resumes a failed 20,000-line review and retains a validated finding from its last line", async () => {
  const source = `@@ -0,0 +1,20000 @@\n${"+ordinary\n".repeat(19_999)}+lostData()\n`;
  const head = "b".repeat(40);
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/files"))
        return Response.json([
          {
            filename: "generated.ts",
            status: "added",
            patch: source,
            additions: 20_000,
          },
        ]);
      if (path.endsWith("/commits")) return Response.json([]);
      if (path.endsWith("/pulls/1"))
        return Response.json({
          number: 1,
          title: "Generate",
          head: { sha: head },
          base: { sha: "a".repeat(40) },
        });
      throw Error("Unexpected read");
    });
  const base: FileReport = {
    summary: "Adds generated code.\n\nMost lines are ordinary.",
    scores: fixtureScores(0),
    level: "ok",
    findings: [],
  };
  let fail = true,
    failCombine = true;
  const seen: number[] = [];
  const summariseFile: PullAssessments["summariseFile"] = async (_, change) => {
    const lines = changedDiffLines(change.patch);
    if (!change.findingCheck) {
      if (fail && seen.length) throw new ReviewError("Failed block.");
      seen.push(...lines.map((r) => r.line));
    }
    if (!change.patch.includes("lostData")) return base;
    const comment = "The generated cleanup discards data.";
    return {
      ...base,
      level: "dangerous",
      scores: {
        ...fixtureScores(0),
        correctness: { score: 4, reason: comment },
      },
      findings: [
        {
          area: "correctness",
          kind: "loss",
          side: "after",
          startLine: 20_000,
          endLine: 20_000,
          comment,
        },
      ],
    };
  };
  const cache = new ReviewCache();
  const events: ReviewProgress[] = [];
  const run = () =>
    summariseSelection(
      {
        summariseFile,
        summarisePull: async () => ({
          summary: base.summary,
          scores: base.scores,
          level: base.level,
        }),
        combineFileSummaries: async () => {
          if (failCombine) throw new ReviewError("Combine failed.");
          return { summary: base.summary };
        },
      },
      {
        grant: { url: "https://github.com/acme/generated", auth: "github" },
        credentials: { mode: "github", token: "fixture" },
        number: 1,
        signal: new AbortController().signal,
        cache,
        execution: {
          progress: (e) => {
            events.push(e);
          },
        },
      },
    );
  try {
    await expect(run()).rejects.toThrow(
      /Block 2 failed \(1 of .*reuse 1 completed block /,
    );
    expect(events.some((e) => e.kind === "file-done")).toBe(false);
    fail = false;
    await expect(run()).rejects.toThrow(
      "the file explanation could not be combined",
    );
    expect(events.some((e) => e.kind === "file-done")).toBe(false);
    failCombine = false;
    events.length = 0;
    await run();
    expect(events.filter((e) => e.kind === "file-start")).toEqual([
      expect.objectContaining({
        chunk: {
          completed: fileChunks(source).length,
          total: fileChunks(source).length,
        },
      }),
    ]);
    expect(seen).toEqual(Array.from({ length: 20_000 }, (_, i) => i + 1));
    const done = events.find((e) => e.kind === "file-done");
    expect(done).toMatchObject({
      file: {
        report: {
          reviewedChunks: fileChunks(source).length,
          level: "dangerous",
          findings: [{ startLine: 20_000 }],
        },
      },
    });
  } finally {
    fetch.mockRestore();
  }
});
