import { expect, it } from "vitest";
import { groupModels } from "../../src/preferences/model-catalog";

it("groups model families and sorts numeric versions across differently named variants", () => {
  const models = [
    { id: "gpt-5.9", name: "GPT-5.9" },
    { id: "claude-opus-4-1", name: "Claude Opus 4.1" },
    { id: "gemini-3-pro", name: "Gemini 3 Pro" },
    { id: "custom", name: "Custom model", provider: "Local" },
    { id: "gpt-5.10", name: "GPT-5.10" },
    { id: "gpt-4o-2024-05-13", name: "GPT-4o May" },
    { id: "unattributed", name: "Unattributed" },
    { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
    { id: "gpt-4o-2024-08-06", name: "GPT-4o August" },
  ];
  expect(
    groupModels(models).map(({ label, options }) => [
      label,
      options.map(({ id }) => id),
    ]),
  ).toEqual([
    ["Anthropic", ["claude-sonnet-4-5", "claude-opus-4-1"]],
    ["Google", ["gemini-3-pro"]],
    ["Local", ["custom"]],
    [
      "OpenAI",
      ["gpt-5.10", "gpt-5.9", "gpt-4o-2024-08-06", "gpt-4o-2024-05-13"],
    ],
    ["Other", ["unattributed"]],
  ]);
});
