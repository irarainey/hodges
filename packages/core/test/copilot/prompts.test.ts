import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { reviewBudget } from "../../src/contracts/api";
import {
  chatPrompt,
  connectionPrompt,
  conversationTitlePrompt,
  descriptionPrompt,
  fileSummaryPrompt,
  overviewGroupPrompt,
  reviewPrompt,
} from "../../src/copilot/prompts";

it("requires bare JSON in structured system prompts, not in text replies", () => {
  const rule = "Return exactly one valid JSON value in the requested shape";
  for (const prompt of [
    ...(["file", "commit", "whole PR"] as const).map((scope) =>
      reviewPrompt(scope, reviewBudget(scope)),
    ),
    descriptionPrompt,
    overviewGroupPrompt,
    fileSummaryPrompt(reviewBudget("file")),
  ]) {
    expect(prompt.instruction).toContain(rule);
    expect(prompt.instruction).toContain("`retryCount` or `Job<T>`");
    expect(prompt.instruction).toContain("when no retries remain");
  }
  for (const prompt of [connectionPrompt, chatPrompt, conversationTitlePrompt])
    expect(prompt.instruction).not.toContain(rule);
});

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
    /first descriptive '### ' heading or change bullet, most consequential first/i,
  );
  expect(final.instruction).toMatch(
    /set changeCount to the number of distinct meaningful outcomes/i,
  );
  expect(final.instruction).toMatch(
    /across the whole PR before choosing the lead/i,
  );
  expect(overviewGroupPrompt.instruction).toMatch(
    /most consequential outcome in this group first/i,
  );
  expect(overviewGroupPrompt.prompt).toContain("original array indexes");
});

it("prefers descriptive sections even in short PR overviews but keeps simple changes unsectioned", () => {
  const { instruction } = reviewPrompt(
    "whole PR",
    reviewBudget("whole PR", "short"),
  );
  expect(instruction).toMatch(
    /by default, organise the breakdown under descriptive '### ' subheadings in impact order/i,
  );
  expect(instruction).toMatch(
    /two or more questions a reader might return to, even in a short overview/i,
  );
  expect(instruction).toMatch(/skip headings for a simple PR/i);
  expect(instruction).not.toContain("No headings or labels.");
  for (const scope of ["file", "commit"] as const) {
    expect(
      reviewPrompt(scope, reviewBudget(scope, "long")).instruction,
    ).toContain("No headings or labels.");
  }
});
