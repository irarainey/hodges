import { readFileSync } from "node:fs";
import type { ReviewBudget } from "./contracts";
import { findingKindLabels } from "./file-findings";
import { documentAreaLabels, type ReviewProfile, riskAreaLabels } from "./risk";

function readPrompt(name: string) {
  return readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8")
    .replaceAll("\r\n", "\n")
    .trimEnd();
}

const review = readPrompt("review");
const riskRubric = readPrompt("risk-rubric");
const documentRubric = readPrompt("document-rubric");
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
  { scope, length, summary, rationale, reasonChars }: ReviewBudget,
  profile: ReviewProfile = "code",
) {
  const labels = profile === "document" ? documentAreaLabels : riskAreaLabels;
  const scores = Object.fromEntries(
    Object.keys(labels).map((key) => [
      key,
      scope === "file" ? 0 : { score: null, reason: "..." },
    ]),
  );
  return template
    .replaceAll("{{riskRubric}}", () =>
      profile === "document" ? documentRubric : riskRubric,
    )
    .replaceAll("{{scores}}", JSON.stringify(scores))
    .replaceAll("{{findingKinds}}", Object.keys(findingKindLabels).join(", "))
    .replaceAll("{{reasonChars}}", String(reasonChars))
    .replaceAll("{{length}}", length)
    .replaceAll(
      "{{summaryBudget}}",
      `at most ${summary.max} words (${summary.chars} characters)`,
    )
    .replaceAll(
      "{{rationaleBudget}}",
      `at most ${rationale.max} words (${rationale.chars} characters)`,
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
