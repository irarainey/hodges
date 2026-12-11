import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { reviewBudget } from "../../src/contracts/api";
import {
  chatPrompt,
  overviewGroupPrompt,
  reviewPrompt,
} from "../../src/copilot/prompts";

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

it("asks for impact-first ordering both within large-PR groups and across the final overview", () => {
  const final = reviewPrompt("whole PR", reviewBudget("whole PR", "short"));
  expect(final.instruction).toMatch(
    /most consequential change in the opening/i,
  );
  expect(final.instruction).toMatch(
    /across the whole PR before choosing the lead/i,
  );
  expect(overviewGroupPrompt.instruction).toMatch(
    /most consequential outcome in this group first/i,
  );
  expect(overviewGroupPrompt.prompt).toContain("original array indexes");
});

it("directs long multi-topic PR overviews to use sections without forcing them on short or single-topic reviews", () => {
  const { instruction } = reviewPrompt(
    "whole PR",
    reviewBudget("whole PR", "long"),
  );
  expect(instruction).toMatch(
    /long overview covering distinct topics, use one level of '### ' subheadings/i,
  );
  expect(instruction).toMatch(
    /skip headings when there is only one coherent topic or a short list/i,
  );
  expect(instruction).not.toContain("No headings or labels.");
  for (const scope of ["file", "commit"] as const) {
    expect(
      reviewPrompt(scope, reviewBudget(scope, "long")).instruction,
    ).toContain("No headings or labels.");
  }
});
