import type { FileFinding, FileReport } from "@workspace/core/contracts";
import { expect, it } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { patchAnnotations } from "../../src/diff/annotations";
import { splitHunks } from "../../src/diff/hunks";

const patch = [
  "@@ -19,3 +21,2 @@",
  " keep",
  "-old1",
  "-old2",
  "+new",
  "@@ -40,2 +50,2 @@",
  "+partial",
  "@@ -60 +80 @@",
  "-single",
  "+replacement",
].join("\n");
const change = { patch, path: "src/policy/rules.ts" };

function finding(
  side: FileFinding["side"],
  startLine: number,
  endLine = startLine,
): FileFinding {
  return {
    area: "security",
    kind: "access",
    side,
    startLine,
    endLine,
    comment: "Check the new policy.",
  };
}

function report(...findings: FileFinding[]): FileReport {
  return {
    summary: "Updated policy.",
    level: "risky",
    scores: {
      ...fixtureScores(2),
      security: { score: 3, reason: "A missing check." },
    },
    findings,
  };
}

it("anchors deleted ranges and added lines using source coordinates, even around incomplete blocks", () => {
  const notes = patchAnnotations(
    { ...change, previousPath: "src/legacy/rules.ts" },
    report(
      finding("before", 20, 21),
      finding("after", 50),
      finding("after", 80),
    ),
  );
  expect(
    notes.map(({ location, hunk, patchLines }) => [location, hunk, patchLines]),
  ).toEqual([
    ["Removed 20–21", 0, [2, 3]],
    ["After 50", 1, [6]],
    ["After 80", 2, [9]],
  ]);
  expect(splitHunks(patch).map(({ hunk }) => hunk?.id)).toEqual([
    0,
    undefined,
    2,
  ]);
  expect(notes[1].title).toBe("Risky · Access or disclosure");
  expect(notes[0].copyText).toBe(
    "src/legacy/rules.ts:20-21 (removed; now src/policy/rules.ts)\n\nCheck the new policy.",
  );
  expect(notes[2].copyText).toBe(
    "src/policy/rules.ts:80\n\nCheck the new policy.",
  );
});

it("does not annotate context, an unavailable range, the wrong side or a lower-risk area", () => {
  const notes = patchAnnotations(
    change,
    report(
      finding("before", 19, 20),
      finding("after", 50, 51),
      finding("after", 60),
      { ...finding("after", 80), area: "performance" },
    ),
  );
  expect(notes).toEqual([]);
});

it("numbers reachable notes in diff order across split and unified excerpts", () => {
  const notes = patchAnnotations(
    change,
    report(
      finding("after", 80),
      finding("before", 19),
      finding("after", 50),
      finding("before", 20),
    ),
  );
  expect(
    notes.map(({ id, total, startLine }) => [id, total, startLine]),
  ).toEqual([
    [0, 3, 20],
    [1, 3, 50],
    [2, 3, 80],
  ]);
});

it("labels each comment by its own risk even when the file is dangerous", () => {
  const mixed = report(
    finding("before", 20),
    { ...finding("after", 50), area: "correctness", kind: "loss" },
    { ...finding("after", 80), area: "performance" },
  );
  const notes = patchAnnotations(change, {
    ...mixed,
    level: "dangerous",
    scores: {
      ...mixed.scores,
      correctness: { score: 4, reason: "Data loss." },
    },
  });
  expect(notes.map(({ title }) => title)).toEqual([
    "Risky · Access or disclosure",
    "Dangerous · Data loss",
  ]);
});
