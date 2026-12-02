import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { reviewBudget } from "../../src/contracts/api";
import { chatPrompt, reviewPrompt } from "../../src/copilot/prompts";

it("uses the same pair-programmer guidance for file, commit and PR reviews and follow-up chat", () => {
  const guidance = readFileSync(
    new URL("../../src/copilot/prompts/pair-programmer.md", import.meta.url),
    "utf8",
  )
    .replaceAll("\r\n", "\n")
    .trim();
  for (const scope of ["file", "commit", "whole PR"] as const) {
    expect(
      reviewPrompt(scope, reviewBudget(scope, "medium")).instruction,
    ).toContain(guidance);
  }
  expect(chatPrompt.instruction).toContain(guidance);
});
