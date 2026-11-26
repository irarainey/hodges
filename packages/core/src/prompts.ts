import { readFileSync } from "node:fs";

function readPrompt(name: string) {
  return readFileSync(new URL(`./prompts/${name}.md`, import.meta.url), "utf8")
    .replaceAll("\r\n", "\n")
    .trimEnd();
}

const review = readPrompt("review");
const request = readPrompt("review-request");
const scopes = {
  get_pr_evidence: readPrompt("pull-request"),
  get_file_diff: readPrompt("file-review"),
};
export type ReviewTool = keyof typeof scopes;

export function reviewPrompt(tool: ReviewTool) {
  return {
    instruction: review
      .replaceAll("{{tool}}", tool)
      .replaceAll("{{scope}}", () => scopes[tool]),
    prompt: request.replaceAll("{{tool}}", tool),
  };
}

export const connectionPrompt = {
  instruction: readPrompt("connection-test"),
  prompt: readPrompt("connection-request"),
};
