import { describe, expect, it } from "vitest";
import { fixtures, score } from "../../scripts/batch-fixtures";
import {
  BatchExperiment,
  batchEvidence,
  parseBatch,
} from "../../scripts/batch-review";
import { reviewBudget } from "../../src/contracts/api";
import { ReviewFormatError } from "../../src/review/reports/parse";

const pair = fixtures.slice(0, 2);
const changes = pair.map((f) => f.change);
const rows = pair.map((f, index) => ({
  path: f.change.path,
  citedRow: `${index + 1}:+1`,
  report: f.report,
}));
const parse = (value: unknown) =>
  parseBatch(
    JSON.stringify(value),
    changes,
    reviewBudget("file", "short"),
    "test",
  );

describe("offline independent batch candidate", () => {
  it("does not apply a single rubric to a batch of different content types", () => {
    expect(() =>
      batchEvidence([changes[0], { ...changes[1], path: "config.ini" }]),
    ).toThrow("one file review profile");
  });
  it("rejects non-loopback providers before starting the SDK", async () => {
    const service = new BatchExperiment(process.cwd());
    await expect(
      service.summariseBatch(
        {
          mode: "byok",
          provider: "openai",
          baseUrl: "https://example.invalid/v1",
          apiKey: "unused",
          model: "fixture",
        },
        changes,
        new AbortController().signal,
        "short",
      ),
    ).rejects.toThrow("loopback");
  });

  it("binds reversed output to full paths and host-side fingerprints", () => {
    expect(batchEvidence(changes).map((f) => f.path)).toEqual(
      changes.map((f) => f.path),
    );
    expect(batchEvidence(changes)[0]).not.toHaveProperty("fingerprint");
    const reviews = parse(rows.toReversed());
    expect(reviews).toEqual(
      pair.map(({ change, report, expected }) => ({
        path: change.path,
        fingerprint: change.fingerprint,
        report: { ...report, level: expected, model: "test" },
      })),
    );
    expect(score(changes, reviews)).toEqual({
      grounded: 2,
      missing: 0,
      misattributed: 0,
    });
  });

  it("only offers nonblank changes with source coordinates inside a hunk", () => {
    const [file] = batchEvidence([
      {
        ...changes[0],
        patch: "--- a\n+++ b\n@@ -9,2 +12,3 @@\n keep\n-old\n+  \n+new",
      },
    ]);
    expect(file.changedRows).toEqual(["1:-10", "1:+14"]);
    expect(() => parse([{ ...rows[0], citedRow: "1:+14" }, rows[1]])).toThrow(
      ReviewFormatError,
    );
  });

  it("refuses partial, oversized or duplicate evidence rather than truncating it", () => {
    const file = changes[0];
    for (const files of [
      [],
      [file, file],
      [...changes, fixtures[2].change],
      [{ ...file, partial: true }],
      [{ ...file, patch: "--- old\n+++ new\n@@ -1 +1 @@\n context" }],
      [{ ...file, patch: `+${"λ".repeat(1_100)}` }],
      changes.map((f) => ({
        ...f,
        patch: `@@ -0,0 +1 @@\n+${"x".repeat(1_600)}`,
      })),
    ])
      expect(() => batchEvidence(files)).toThrow();
  });

  it("requires complete unique entries, per-file evidence and the file report schema", () => {
    const [a, b] = rows;
    for (const values of [
      [a],
      [a, a],
      [a, { ...b, path: "limit.ts" }],
      [a, { ...b, citedRow: a.citedRow }],
      [a, { ...b, citedRow: changes[1].patch.split("\n").at(-1) }],
      [a, { ...b, report: { ...b.report, summary: "" } }],
      [a, { ...b, report: { ...b.report, rationale: "many ".repeat(51) } }],
      [a, { ...b, report: { ...b.report, level: "safe" } }],
      [a, { ...b, fingerprint: "model-chosen" }],
    ])
      expect(() => parse(values)).toThrow(ReviewFormatError);
  });

  it("flags semantically swapped and missing seeded findings even when envelopes validate", () => {
    const [a, b] = rows;
    const reviews = parse([
      { ...a, report: b.report },
      { ...b, report: a.report },
    ]);
    expect(score(changes, reviews)).toEqual({
      grounded: 0,
      missing: 2,
      misattributed: 2,
    });
    reviews[0].report = {
      ...a.report,
      level: pair[0].expected,
      summary: "Changes a condition.",
    };
    expect(score(changes, reviews)).toEqual({
      grounded: 0,
      missing: 2,
      misattributed: 1,
    });
  });
});
