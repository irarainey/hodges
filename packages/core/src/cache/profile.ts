import { createHash } from "node:crypto";
import {
  defaultReviewLength,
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
} from "../copilot/prompts";
import { type ReviewProfile, scorecards } from "../review/reports/risk";

export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

const promptVersions = new Map(
  reviewLengths.map((length) => [
    length,
    digest([
      "complete-file-chunks-v2",
      fileSummaryPrompt(reviewBudget("file", length)),
      ...(Object.keys(scorecards) as ReviewProfile[]).flatMap((profile) =>
        (["file", "whole PR", "commit"] as const)
          .filter((scope) => scope !== "file" || profile !== "mixed")
          .map((scope) =>
            reviewPrompt(scope, reviewBudget(scope, length), profile),
          ),
      ),
      reviewCorrection("{{problem}}"),
      descriptionPrompt,
      overviewGroupPrompt,
      findingCheckInstruction,
    ]),
  ]),
);

const rubberduckVersion = digest(rubberduckInstruction);

export function profileKey(
  model?: string,
  length: ReviewLength = defaultReviewLength,
  guidance?: string,
) {
  return JSON.stringify([
    model,
    length,
    promptVersions.get(length),
    ...(model?.includes(",") ? [rubberduckVersion] : []),
    ...(guidance ? [digest(guidance)] : []),
  ]);
}
