import { defineTool } from "@microsoft/copilot-sdk";
import type { Activity } from "../observability/activity-log";
import {
  recordHandledException,
  recordUsedModel,
} from "../observability/host-diagnostics";
import { recordReviewMetric } from "../observability/review-metrics";
import { ReviewFormatError } from "../review/reports/parse";
import { reviewCorrection, withUserGuidance } from "./prompts";
import type { ClientTask } from "./runtime";

export const mockDiff = defineTool("get_pr_diff", {
  description: "Return a fixed demonstration diff, not a real repository.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  skipPermission: true,
  handler: () => "@@ -1 +1 @@\n-Hello\n+Hello, reviewer!",
});

export interface AgentTask<T> {
  action?: Activity;
  model?: string;
  tool?: typeof mockDiff;
  guidance?: string;
  maxOutputTokens?: number;
  instruction: string;
  prompt: string;
  correctionPrompt?: string;
  onText?: (text: string) => void;
  result: (content: string, model?: string) => T;
}

export function sessionTask<T>(task: AgentTask<T>): ClientTask<T> {
  return async (
    client,
    credentials,
    lifetime,
    home,
    timeoutMs,
    retryDeadline,
  ) => {
    const model =
      task.model ??
      (credentials.mode === "byok" ? credentials.model : undefined);
    const creating = performance.now();
    recordReviewMetric("sdkSessions");
    const session = await client
      .createSession({
        model: credentials.mode === "byok" ? "hodges/selected" : model,
        ...(credentials.mode === "byok" && {
          inference: {
            providers: [
              {
                name: "hodges",
                type: credentials.provider,
                baseUrl: credentials.baseUrl,
                ...(credentials.apiKey && { apiKey: credentials.apiKey }),
              },
            ],
            models: [
              {
                provider: "hodges",
                id: "selected",
                modelId: model,
                wireModel: model,
                maxOutputTokens: task.maxOutputTokens,
              },
            ],
          },
        }),
        github: {
          telemetryEnabled: false,
          ...(credentials.mode === "byok" && { capi: { enabled: false } }),
        },
        tools: {
          availableTools: task.tool ? [`custom:${task.tool.name}`] : [],
          excludedTools: ["builtin:*", "mcp:*"],
          definitions: task.tool ? [task.tool] : [],
          search: { enabled: false },
        },
        permissions: {
          onRequest: () => ({
            kind: "denied-no-approval-rule-and-could-not-request-from-user",
          }),
        },
        events: { streaming: true },
        enableConfigDiscovery: false,
        hooks: { enableRepositoryHooks: false },
        skills: { enabled: false },
        workingDirectory: home,
        state: { infiniteSessions: { enabled: false } },
        systemMessage: {
          mode: "replace",
          content: task.instruction,
        },
      })
      .finally(() =>
        recordReviewMetric("sessionCreateMs", performance.now() - creating),
      );
    let dispatches = 0;
    let turns = 0;
    try {
      lifetime.throwIfAborted();
      let streamed = false;
      session.on("assistant.message_delta", ({ data }) => {
        if (task.onText && !lifetime.aborted && data.deltaContent) {
          streamed = true;
          task.onText(data.deltaContent);
        }
      });
      session.on("assistant.turn_start", () => {
        turns++;
      });
      // SDK logical dispatches may include internal reconnects/fallbacks;
      // only the provider itself can count actual HTTP requests.
      session.on("model.call_finished", () => {
        dispatches++;
      });
      let prompt = task.prompt;
      for (let attempt = 0; ; attempt++) {
        recordReviewMetric("sdkSends");
        const result = await session.sendAndWait(
          withUserGuidance(prompt, task.guidance),
          timeoutMs,
        );
        lifetime.throwIfAborted();
        const usedModel =
          credentials.mode === "byok" ? model : (result?.data.model ?? model);
        recordUsedModel(usedModel);
        if (task.onText && !streamed) {
          if (!result?.data.content)
            throw new Error("The provider returned no text.");
          task.onText?.(result.data.content);
        }
        try {
          return task.result(result?.data.content ?? "", usedModel);
        } catch (error) {
          if (attempt || !(error instanceof ReviewFormatError)) throw error;
          const next = await retryDeadline();
          if (next === undefined) throw error;
          timeoutMs = next;
          recordReviewMetric("formatRetries");
          recordHandledException("model-format", error);
          prompt =
            task.correctionPrompt ??
            (task.action === "checkDescription" ||
            task.action === "combineOverviewGroup"
              ? error.correction
              : reviewCorrection(error.correction));
        }
      }
    } finally {
      if (turns) recordReviewMetric("agentTurns", turns);
      if (dispatches) recordReviewMetric("modelDispatches", dispatches);
      await session.disconnect();
    }
  };
}
