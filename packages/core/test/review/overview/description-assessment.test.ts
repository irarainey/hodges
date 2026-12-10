import { expect, it } from "vitest";
import {
  type DescriptionEvidence,
  parseDescriptionAssessment,
} from "../../../src/review/overview/description";
import { ReviewFormatError } from "../../../src/review/reports/errors";

const evidence: DescriptionEvidence = {
  title: "Handle failed saves",
  description: "The editor will automatically retry the save.",
  coverage: { listed: 2, reviewed: 1, partialDiffs: 0, listTruncated: false },
  files: [
    {
      path: "editor.ts",
      status: "modified",
      summary: "The draft is retained for a manual retry.",
    },
    { path: "storage.ts", status: "modified", summary: undefined },
  ],
};
const reason =
  "The draft survives a failure, but the user must retry manually.";
const parse = (explanation: unknown) =>
  parseDescriptionAssessment(
    JSON.stringify({ verdict: "Misleading", explanation }),
    evidence,
  );

it("keeps a file-backed explanation separate from optional overview context", () => {
  const explanation = { reason };
  expect(parse(explanation)).toEqual({ verdict: "Misleading", explanation });
});

it("accepts independent verdict points as bullets without treating the overview note as a list", () => {
  const reason =
    "The wording only partly matches.\n\n- Recovery is manual.\n  - Failed saves keep the draft as described.\n  - The user must start the next attempt.";
  expect(parse({ reason })).toEqual({
    verdict: "Misleading",
    explanation: { reason },
  });
  expect(() =>
    parseDescriptionAssessment(
      JSON.stringify({
        verdict: "Good description",
        explanation: { reason },
        note: "- First detail.\n- Another detail.",
      }),
      evidence,
    ),
  ).toThrow(ReviewFormatError);
});

it.each([
  undefined,
  { reason: "" },
  { reason: "Misleading" },
  { reason: evidence.description },
  {
    reason: `Two differences matter.\n\n- ${evidence.description}\n- The draft survives.`,
  },
  { reason: "Two differences matter.\n\n- git status" },
  {
    reason:
      "Two differences matter.\n\n- A draft survives.\n  - Retries are manual.\n    - Too deep.",
  },
  { reason: "Two differences matter.\n  - Missing parent." },
  { reason: "- Recovery is manual.\n  - git status" },
  { reason: `${"Word ".repeat(80)}word.` },
  {
    reason: "Drafts survive. Retries are manual. Storage is unavailable.",
  },
  { reason, paths: ["editor.ts"] },
])("rejects malformed or unsupported model explanations: %j", (explanation) => {
  expect(() => parse(explanation)).toThrow(ReviewFormatError);
});
