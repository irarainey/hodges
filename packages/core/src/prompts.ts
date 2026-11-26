import { readFileSync } from "node:fs";
import type { ReviewBudget } from "./contracts";

function readPrompt(name: string) {
  return readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8")
    .replaceAll("\r\n", "\n")
    .trimEnd();
}

const review = readPrompt("review");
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

export function reviewPrompt(
  tool: ReviewTool,
  { length, summary, rationale }: ReviewBudget,
) {
  return {
    instruction: review
      .replaceAll("{{tool}}", tool)
      .replaceAll("{{length}}", length)
      .replaceAll(
        "{{summaryBudget}}",
        `${summary.min} to ${summary.max} words (max ${summary.chars} characters)`,
      )
      .replaceAll(
        "{{rationaleBudget}}",
        `${rationale.min} to ${rationale.max} words (max ${rationale.chars} characters)`,
      )
      .replaceAll("{{scope}}", () => scopes[tool]),
    prompt: request.replaceAll("{{tool}}", tool),
  };
}

export const connectionPrompt = {
  instruction: readPrompt("connection-test"),
  prompt: readPrompt("connection-request"),
};
