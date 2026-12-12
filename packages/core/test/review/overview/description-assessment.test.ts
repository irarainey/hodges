import { expect, it } from "vitest";
import {
  activityLog,
  diagnosticLine,
} from "../../../src/observability/activity-log";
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
  [{ extra: "private-deployment" }, "invalid-fields"],
  [{ verdict: "private-deployment" }, "description-verdict"],
  [
    { explanation: { reason, paths: ["private-deployment"] } },
    "description-explanation",
  ],
  [
    { explanation: { reason: "A private-deployment. Second. Third." } },
    "description-reason-format",
  ],
  [
    { explanation: { reason: "private-deployment ".repeat(81) } },
    "description-reason-length",
  ],
  [{ note: "private-deployment" }, "description-note"],
  [
    { explanation: { reason: evidence.description } },
    "description-copied-wording",
  ],
] as const)(
  "logs the specific description rule without quoting the rejected field",
  (override, rule) => {
    const lines: string[] = [];
    const finish = activityLog("desktop", (entry) =>
      lines.push(diagnosticLine(entry)),
    )("modelAttempt");
    try {
      parseDescriptionAssessment(
        JSON.stringify({
          verdict: "Clear",
          explanation: { reason },
          ...override,
        }),
        evidence,
      );
    } catch (error) {
      finish("failed", undefined, error);
    }
    expect(lines.at(-1)).toContain(`rule=${rule}`);
    expect(lines.join("")).not.toContain("private-deployment");
    expect(lines.join("")).not.toContain(evidence.description);
  },
);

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
