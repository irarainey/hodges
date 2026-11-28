import { readFileSync } from "node:fs";
import type { ReviewBudget } from "./contracts";
import { findingKindLabels } from "./file-findings";
import { type ReviewProfile, scorecards } from "./risk";

function readPrompt(name: string) {
  return readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8")
    .replaceAll("\r\n", "\n")
    .trimEnd();
}

const pairProgrammer = readPrompt("pair-programmer");
const review = readPrompt("review");
const rubrics = {
  code: readPrompt("risk-rubric"),
  document: readPrompt("document-rubric"),
  configuration: readPrompt("configuration-rubric"),
  mixed: readPrompt("mixed-rubric"),
} satisfies Record<ReviewProfile, string>;
const request = readPrompt("review-request");
const correction = readPrompt("review-correction");
const scopes = {
  "whole PR": readPrompt("pull-request"),
  commit: readPrompt("commit-review"),
  file: readPrompt("file-review"),
};

export function reviewCorrection(problem: string) {
  return correction.replace("{{problem}}", () => problem);
}

export function formatReviewInstructions(
  template: string,
  { scope, length, summary, reasonChars }: ReviewBudget,
  profile: ReviewProfile = "code",
) {
  const areas = scorecards[profile];
  const scores = Object.fromEntries(
    Object.keys(areas).map((key) => [
      key,
      scope === "file" ? 0 : { score: null, reason: "..." },
    ]),
  );
  return `${pairProgrammer}\n\n${template}`
    .replaceAll("{{riskRubric}}", () => rubrics[profile])
    .replaceAll(
      "{{weights}}",
      Object.entries(areas)
        .map(([key, { weight }]) => `${key} ${weight}%`)
        .join(", "),
    )
    .replaceAll("{{scores}}", JSON.stringify(scores))
    .replaceAll("{{findingKinds}}", Object.keys(findingKindLabels).join(", "))
    .replaceAll("{{reasonChars}}", String(reasonChars))
    .replaceAll("{{length}}", length)
    .replaceAll(
      "{{summaryBudget}}",
      `at most ${summary.max} words (${summary.chars} characters)`,
    );
}

export function reviewPrompt(
  scope: keyof typeof scopes,
  budget: ReviewBudget,
  profile: ReviewProfile = "code",
) {
  return {
    instruction: formatReviewInstructions(
      review.replace("{{scope}}", () => scopes[scope]),
      budget,
      profile,
    ),
    prompt: request,
  };
}

export const connectionPrompt = {
  instruction: readPrompt("connection-test"),
  prompt: readPrompt("connection-request"),
};

export const chatPrompt = {
  instruction: `${pairProgrammer}\n\n${readPrompt("review-chat")}`,
  prompt:
    "Answer the last question in the context of this review. A short follow-up can refer to an earlier turn. Here is the data:",
};

export const descriptionPrompt = {
  instruction: readPrompt("description-check"),
  prompt: "Check the PR title and description against these reviewed changes:",
};
