import { readFileSync } from "node:fs";
import type { ReviewBudget } from "./contracts";
import { riskAreaLabels } from "./risk";

function readPrompt(name: string) {
  return readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8")
    .replaceAll("\r\n", "\n")
    .trimEnd();
}

const review = readPrompt("review");
const riskRubric = readPrompt("risk-rubric");
const scoreTemplate = JSON.stringify(
  Object.fromEntries(
    Object.keys(riskAreaLabels).map((area) => [
      area,
      { score: null, reason: "..." },
    ]),
  ),
);
const request = readPrompt("review-request");
const correction = readPrompt("review-correction");
const scopes = {
  get_pr_evidence: readPrompt("pull-request"),
  get_file_diff: readPrompt("file-review"),
};
export type ReviewTool = keyof typeof scopes;

export function reviewCorrection(problem: string) {
  return correction.replace("{{problem}}", () => problem);
}

export function formatReviewInstructions(
  template: string,
  { length, summary, rationale }: ReviewBudget,
) {
  return template
    .replaceAll("{{riskRubric}}", () => riskRubric)
    .replaceAll("{{scores}}", scoreTemplate)
    .replaceAll("{{length}}", length)
    .replaceAll(
      "{{summaryBudget}}",
      `${summary.min} to ${summary.max} words (max ${summary.chars} characters)`,
    )
    .replaceAll(
      "{{rationaleBudget}}",
      `${rationale.min} to ${rationale.max} words (max ${rationale.chars} characters)`,
    );
}

export function reviewPrompt(tool: ReviewTool, budget: ReviewBudget) {
  return {
    instruction: formatReviewInstructions(review, budget)
      .replaceAll("{{tool}}", tool)
      .replaceAll("{{scope}}", () => scopes[tool]),
    prompt: request.replaceAll("{{tool}}", tool),
  };
}

export const connectionPrompt = {
  instruction: readPrompt("connection-test"),
  prompt: readPrompt("connection-request"),
};
