import type { CopilotClient } from "@microsoft/copilot-sdk";

export const overviewSchema = {
  type: "object",
  additionalProperties: false,
  required: ["outcomes"],
  properties: {
    outcomes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["summary", "inputs"],
        properties: {
          summary: { type: "string" },
          inputs: { type: "array", items: { type: "integer" } },
        },
      },
    },
  },
};

// A runtime belongs to one job and account. Never carry capability hints across jobs.
const textOnly = new WeakMap<CopilotClient, Set<string | undefined>>();
export function canRequestOverviewSchema(
  client: CopilotClient,
  model?: string,
) {
  return !textOnly.get(client)?.has(model);
}
export function rememberTextOnly(client: CopilotClient, model?: string) {
  const models = textOnly.get(client) ?? new Set<string | undefined>();
  models.add(model);
  textOnly.set(client, models);
}

export function unsupportedOverviewSchema(error: unknown) {
  const data =
    error && typeof error === "object" && "data" in error
      ? error.data
      : undefined;
  if (
    !data ||
    typeof data !== "object" ||
    !("statusCode" in data) ||
    (data.statusCode !== 400 && data.statusCode !== 422)
  )
    return false;
  if ("errorType" in data && data.errorType !== "query") return false;
  if (
    "providerErrorCode" in data &&
    data.providerErrorCode === "invalid_json_schema"
  )
    return false;
  if ("providerErrorParam" in data && data.providerErrorParam != null) {
    if (
      data.providerErrorParam !== "response_format" &&
      data.providerErrorParam !== "response_format.type"
    )
      return false;
    if (
      "providerErrorCode" in data &&
      ["unsupported_value", "unsupported_parameter", "unknown_parameter"].some(
        (code) => code === data.providerErrorCode,
      )
    )
      return true;
  }
  return (
    "message" in data &&
    typeof data.message === "string" &&
    /(?:response_format|json_schema|structured outputs?)['"`]?\s+(?:(?:is|are)\s+)?(?:not supported|unsupported|not available)|(?:does not support|unsupported (?:parameter|value):|unrecognized (?:request )?(?:argument|parameter)(?: supplied)?:)\s+['"`]?(?:response_format|json_schema|structured outputs?)\b/i.test(
      data.message,
    )
  );
}
