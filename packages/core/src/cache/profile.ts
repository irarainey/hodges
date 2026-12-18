import { createHash } from "node:crypto";
import {
  defaultReviewLength,
  type ReviewGuidance,
  type ReviewLength,
  reviewBudget,
  reviewLengths,
} from "../contracts/review-options";
import {
  descriptionPrompt,
  fileSummaryPrompt,
  findingCheckInstruction,
  overviewGroupPrompt,
  reviewCorrection,
  reviewPrompt,
  rubberduckInstruction,
} from "../prompts/builder";
import { type ReviewProfile, scorecards } from "../review/reports/risk";

export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function promptVersions(fileOnly: boolean) {
  const scopes = ["file", "whole PR", "commit"] as const;
  return new Map(
    reviewLengths.map((length) => [
      length,
      digest([
        "complete-file-chunks-v2",
        fileSummaryPrompt(reviewBudget("file", length)),
        ...(Object.keys(scorecards) as ReviewProfile[]).flatMap((profile) =>
          scopes
            .filter((scope) =>
              scope === "file" ? profile !== "mixed" : !fileOnly,
            )
            .map((scope) =>
              reviewPrompt(scope, reviewBudget(scope, length), profile),
            ),
        ),
        reviewCorrection("{{problem}}"),
        ...(fileOnly ? [] : [descriptionPrompt, overviewGroupPrompt]),
        findingCheckInstruction,
      ]),
    ]),
  );
}

// Keep the full profile byte-compatible with saved reviews; only new file
// history can prove compatibility independently of changes to overview prompts.
const reviewVersions = promptVersions(false);
const fileVersions = promptVersions(true);
const rubberduckVersion = digest(rubberduckInstruction);

export function profileKey(
  model?: string,
  length: ReviewLength = defaultReviewLength,
  guidance?: ReviewGuidance,
  scope: "review" | "file" = "review",
) {
  return JSON.stringify([
    model,
    length,
    (scope === "file" ? fileVersions : reviewVersions).get(length),
    ...(model?.includes(",") ? [rubberduckVersion] : []),
    ...(guidance?.general || guidance?.repository
      ? [digest([guidance.general || null, guidance.repository || null])]
      : []),
  ]);
}
