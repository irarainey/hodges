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
    /first descriptive '### ' heading, most consequential first/i,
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

it("compares behaviour across moves without treating a refactor as a new feature", () => {
  const file = reviewPrompt("file", reviewBudget("file"));
  expect(file.instruction).toMatch(/previousPath to path/);
  expect(file.instruction).toMatch(/don't invent changed lines/i);
  expect(fileSummaryPrompt(reviewBudget("file")).instruction).toMatch(
    /removals with additions across blocks/i,
  );
  expect(overviewGroupPrompt.instruction).toMatch(
    /matchingTextPath.*another group/i,
  );
  const final = reviewPrompt("whole PR", reviewBudget("whole PR", "short"));
  expect(final.instruction).toMatch(
    /compare the old and new behaviour across files and groups/i,
  );
  expect(final.instruction).toMatch(/mainly a refactor.*first explanation/i);
  expect(final.instruction).toMatch(
    /behaviour also changes.*priority by impact/i,
  );
  expect(final.instruction).toMatch(
    /neither identical text nor a rename proves equivalent behaviour/i,
  );
});

it("requires a section per outcome even in short multi-change overviews, not in file or commit reviews", () => {
  const { instruction } = reviewPrompt(
    "whole PR",
    reviewBudget("whole PR", "short"),
  );
  expect(instruction).toMatch(
    /give each distinct outcome its own heading, even in a short review/i,
  );
  expect(instruction).toMatch(
    /for a single change, lead with its effect in a plain paragraph/i,
  );
  expect(instruction).not.toContain("No headings or labels.");
  for (const scope of ["file", "commit"] as const) {
    expect(
      reviewPrompt(scope, reviewBudget(scope, "long")).instruction,
    ).toContain("No headings or labels.");
  }
});
