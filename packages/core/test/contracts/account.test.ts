import { expect, it } from "vitest";
import { validateCredentials } from "../../src/contracts/account";

const local = {
  mode: "byok",
  provider: "openai",
  baseUrl: "http://127.0.0.1:11434/v1/",
  model: "local-model",
};

it("accepts a keyless endpoint without inventing a credential", () => {
  expect(validateCredentials(local)).toEqual({
    ...local,
    baseUrl: "http://127.0.0.1:11434/v1",
  });
  expect(
    validateCredentials({ ...local, apiKey: " fixture-key " }),
  ).toMatchObject({
    apiKey: "fixture-key",
  });
  expect(() => validateCredentials({ ...local, model: "" })).toThrow(/model/);
  expect(() =>
    validateCredentials({ ...local, baseUrl: "http://remote.test" }),
  ).toThrow(/HTTPS/);
});

it.each([
  ["openai", "https://api.openai.com/v1"],
  ["anthropic", "https://api.anthropic.com"],
  ["azure", "https://example.openai.azure.com"],
  ["openai", "https://example.openai.azure.com/openai/v1/"],
])("requires a key for %s cloud connections", (provider, baseUrl) => {
  expect(() => validateCredentials({ ...local, provider, baseUrl })).toThrow(
    /apiKey/,
  );
});
