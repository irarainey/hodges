import { type AssistantMessageEvent, defineTool } from "@microsoft/copilot-sdk";
import type { ReviewGuidance } from "../contracts/review-options";
import { type Activity, failureOutcome } from "../observability/activity-log";
import { exceptionDetails } from "../observability/exception-details";
import { exceptionLocation } from "../observability/exception-location";
import {
  type HostDiagnosticContext,
  recordHandledException,
  recordUsedModel,
} from "../observability/host-diagnostics";
import {
  assessmentContext,
  modelUsageRecorder,
  recordReviewMetric,
} from "../observability/review-metrics";
import {
  type evidenceMessage,
  reviewCorrection,
  withUserGuidance,
} from "../prompts/builder";
import { modelFailureStatus } from "../review/models/retries";
import { ReviewFormatError } from "../review/reports/parse";
import {
  canRequestOverviewSchema,
  overviewSchema,
  rememberTextOnly,
  unsupportedOverviewSchema,
} from "./overview-format";
import type { ClientTask } from "./runtime";

export const mockDiff = defineTool("get_pr_diff", {
  description: "Return a fixed demonstration diff, not a real repository.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  skipPermission: true,
  handler: () => "@@ -1 +1 @@\n-Hello\n+Hello, reviewer!",
});

export interface AgentTask<T> {
  action?: Activity;
  fileDraft?: boolean;
  model?: string;
  tool?: typeof mockDiff;
  guidance?: ReviewGuidance;
  maxOutputTokens?: number;
  instruction: string;
  prompt: string;
  overviewInput?: ReturnType<typeof evidenceMessage>["overviewInput"];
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
    { retryDeadline, budget, activity },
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
        events: { streaming: Boolean(task.onText) },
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
      const onText = task.onText;
      if (onText)
        session.on("assistant.message_delta", ({ data }) => {
          if (!lifetime.aborted && data.deltaContent) {
            streamed = true;
            onText(data.deltaContent);
          }
        });
      const usage = modelUsageRecorder(task.action);
      if (usage) session.on("assistant.usage", ({ data }) => usage(data));
      session.on("assistant.turn_start", () => {
        turns++;
      });
      // SDK logical dispatches may include internal reconnects/fallbacks;
      // only the provider itself can count actual HTTP requests.
      session.on("model.call_finished", () => {
        dispatches++;
      });
      let prompt = task.prompt;
      const grouping = task.action === "combineOverviewGroup";
      let schema = grouping && canRequestOverviewSchema(client, model);
      let corrected = false;
      let attemptKind: NonNullable<HostDiagnosticContext["attemptKind"]> =
        budget.used ? "fresh-session" : "initial";
      for (;;) {
        const message = withUserGuidance(prompt, task.guidance);
        if (task.overviewInput) {
          if (!corrected) {
            recordReviewMetric(
              "overviewWriteInstructionBytes",
              Buffer.byteLength(task.instruction),
            );
            for (const name of Object.keys(
              task.overviewInput,
            ) as (keyof typeof task.overviewInput)[])
              recordReviewMetric(name, task.overviewInput[name]);
          }
          recordReviewMetric(
            "overviewWriteOtherBytes",
            Buffer.byteLength(message) -
              (corrected ? 0 : task.overviewInput.overviewWriteEvidenceBytes),
          );
        }
        recordReviewMetric("sdkSends");
        if (grouping)
          recordReviewMetric(
            schema ? "overviewSchemaSends" : "overviewTextSends",
          );
        const finish = activity?.enabled()
          ? activity("modelAttempt")
          : undefined;
        const retry = budget.used;
        const context = finish && {
          ...assessmentContext(budget),
          modelTask: task.action ?? "testConnection",
          retry,
          attemptKind,
        };
        const firstFilePass = task.fileDraft && retry === 0;
        if (firstFilePass) recordReviewMetric("fileFirstPassAttempts");
        let stage: "model-call" | "model-result" = "model-call";
        try {
          const result: AssistantMessageEvent | undefined = schema
            ? await session.sendAndWait(
                { prompt: message, responseSchema: overviewSchema },
                timeoutMs,
              )
            : await session.sendAndWait(message, timeoutMs);
          lifetime.throwIfAborted();
          stage = "model-result";
          const usedModel =
            credentials.mode === "byok" ? model : (result?.data.model ?? model);
          recordUsedModel(usedModel);
          if (task.onText && !streamed) {
            if (!result?.data.content)
              throw new Error("The provider returned no text.");
            task.onText?.(result.data.content);
          }
          const value = task.result(result?.data.content ?? "", usedModel);
          if (firstFilePass) recordReviewMetric("fileFirstPassAccepted");
          finish?.("completed", undefined, undefined, { context });
          return value;
        } catch (error) {
          if (firstFilePass) recordReviewMetric("fileFirstPassAccepted", 0);
          if (finish) {
            const cause: unknown = lifetime.aborted ? lifetime.reason : error;
            const details = exceptionDetails(cause);
            const observedAt =
              !details.raisedAt &&
              !details.observedAt &&
              exceptionLocation(new Error("Model failure observed")).raisedAt;
            const providerStatus =
              stage === "model-call" && modelFailureStatus(cause);
            finish(failureOutcome(cause, lifetime), undefined, cause, {
              context: {
                ...context,
                ...details,
                stage,
                ...(observedAt && { observedAt }),
                ...(providerStatus && { providerStatus }),
              },
            });
          }
          lifetime.throwIfAborted();
          if (stage === "model-call") {
            if (!schema || !unsupportedOverviewSchema(error)) throw error;
            rememberTextOnly(client, model);
            const next = await retryDeadline();
            if (next === undefined) throw error;
            timeoutMs = next;
            schema = false;
            attemptKind = "schema-fallback";
            recordReviewMetric("overviewSchemaFallbacks");
            continue;
          }
          if (!(error instanceof ReviewFormatError)) throw error;
          if (grouping)
            recordReviewMetric(
              schema ? "overviewSchemaInvalid" : "overviewTextInvalid",
            );
          if (corrected) throw error;
          const next = await retryDeadline();
          if (next === undefined) throw error;
          timeoutMs = next;
          corrected = true;
          attemptKind = "format-correction";
          recordReviewMetric("formatRetries");
          recordHandledException("model-format", error);
          prompt = task.correctionPrompt
            ? `${error.correction} ${task.correctionPrompt}`
            : task.action === "checkDescription" ||
                task.action === "combineOverviewGroup"
              ? error.correction
              : reviewCorrection(error.correction);
        }
      }
    } finally {
      if (turns) recordReviewMetric("agentTurns", turns);
      if (dispatches) recordReviewMetric("modelDispatches", dispatches);
      await session.disconnect();
    }
  };
}
