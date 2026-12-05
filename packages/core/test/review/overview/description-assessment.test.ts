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

it.each([
  undefined,
  { reason: "" },
  { reason: "Misleading" },
  { reason: evidence.description },
  { reason: `${"Word ".repeat(80)}word.` },
  {
    reason: "Drafts survive. Retries are manual. Storage is unavailable.",
  },
  { reason, paths: ["editor.ts"] },
])("rejects malformed or unsupported model explanations: %j", (explanation) => {
  expect(() => parse(explanation)).toThrow(ReviewFormatError);
});
