import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  CopilotClient,
  defineTool,
  RuntimeConnection,
} from "@github/copilot-sdk";
import {
  type AnalysisEngine,
  appName,
  type Credentials,
  type PullReport,
  type ReviewBudget,
  type ReviewLength,
  type ReviewModel,
  reviewBudget,
  validateCredentials,
} from "./contracts";
import type { FilePatch } from "./file-change";
import {
  connectionPrompt,
  type ReviewTool,
  reviewCorrection,
  reviewPrompt,
} from "./prompts";
import { parsePullReport, ReviewFormatError } from "./pull-report";
import type {
  CommentDraft,
  CommentTarget,
  RiskAssessment,
} from "./pull-requests";
import type { PullEvidence } from "./pull-synthesis";
import { recordReviewMetric } from "./review-metrics";

const mockDiff = defineTool("get_pr_diff", {
  description: "Return a fixed demonstration diff, not a real repository.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  skipPermission: true,
  handler: () => "@@ -1 +1 @@\n-Hello\n+Hello, reviewer!",
});

function runtimeEnv(home: string, localProxy?: string): Record<string, string> {
  // Replace (do not extend) the inherited environment. Never inherit tokens,
  // CLI connection settings, plugin paths, or a user's GitHub CLI configuration.
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    TMPDIR: home,
    TEMP: home,
    TMP: home,
    DO_NOT_TRACK: "1",
    ...(localProxy && {
      HTTP_PROXY: localProxy,
      HTTPS_PROXY: localProxy,
      NO_PROXY: "127.0.0.1",
      http_proxy: localProxy,
      https_proxy: localProxy,
      no_proxy: "127.0.0.1",
    }),
  };
  for (const key of ["PATH", "SystemRoot", "ComSpec", "PATHEXT", "LANG"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

export class CopilotService implements AnalysisEngine {
  constructor(
    private readonly options: {
      cliPath?: string;
      stateDirectory?: string;
      loopbackOnly?: boolean;
    } = {},
  ) {}

  async draftComment(
    target: CommentTarget,
    assessment: RiskAssessment,
  ): Promise<CommentDraft | null> {
    if (assessment.level === "ok" || assessment.level === "low") return null;
    const rationale = assessment.reasons
      .find((reason) => reason.trim())
      ?.trim();
    if (!rationale) return null;
    return {
      target: { ...target },
      body: `Please check this risk: ${rationale}`,
      severity: "consider",
      confidence: assessment.confidence,
      rationale,
    };
  }

  async testConnection(
    input: Credentials,
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void> {
    await this.runAgent(input, signal, {
      tool: mockDiff,
      ...connectionPrompt,
      onText,
      result: () => undefined,
    });
  }

  async summarisePull(
    input: Credentials,
    evidence: PullEvidence,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
  ): Promise<PullReport> {
    return this.assess(input, signal, {
      model,
      name: "get_pr_evidence",
      budget: reviewBudget(evidence.scope, length),
      description:
        "Read the selected PR's stated intent, changed code and file assessments, or grounded assessments of groups of changes for larger PRs.",
      evidence,
    });
  }

  async summariseFile(
    input: Credentials,
    change: FilePatch,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
  ): Promise<PullReport> {
    return this.assess(input, signal, {
      model,
      name: "get_file_diff",
      budget: reviewBudget("file", length),
      description:
        "Read only the displayed diff and path information for the selected file.",
      evidence: {
        path: change.path,
        previousPath: change.previousPath,
        status: change.status,
        patch: change.patch,
        partial: change.partial,
      },
    });
  }

  private async assess(
    input: Credentials,
    signal: AbortSignal,
    task: {
      model?: string;
      name: ReviewTool;
      budget: ReviewBudget;
      description: string;
      evidence: object;
    },
  ): Promise<PullReport> {
    return this.assessEvidence(
      input,
      signal,
      { ...task, ...reviewPrompt(task.name, task.budget) },
      (content, model) => ({ ...parsePullReport(content, task.budget), model }),
    );
  }

  protected async assessEvidence<T>(
    input: Credentials,
    signal: AbortSignal,
    task: {
      model?: string;
      name: string;
      description: string;
      evidence: object;
      instruction: string;
      prompt: string;
    },
    parse: (content: string, model?: string) => T,
  ): Promise<T> {
    let consulted = false;
    const tool = defineTool(task.name, {
      description: task.description,
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      skipPermission: true,
      handler: () => {
        consulted = true;
        return JSON.stringify(task.evidence);
      },
    });
    return this.runAgent(input, signal, {
      model: task.model,
      tool,
      instruction: task.instruction,
      prompt: task.prompt,
      result: (content, model) => {
        if (!consulted) throw new Error("No review evidence was consulted.");
        return parse(content, model);
      },
    });
  }

  async listReviewModels(
    input: Credentials,
    signal: AbortSignal,
  ): Promise<ReviewModel[]> {
    if (input.mode === "byok") return [{ id: input.model, name: input.model }];
    return this.withClient(input, signal, async (client) =>
      (await client.listModels())
        .filter(({ policy }) => !policy || policy.state === "enabled")
        .map(({ id, name }) => ({ id, name })),
    );
  }

  private async withClient<T>(
    input: Credentials,
    signal: AbortSignal,
    run: (
      client: CopilotClient,
      credentials: Credentials,
      lifetime: AbortSignal,
      home: string,
    ) => Promise<T>,
  ): Promise<T> {
    const credentials = validateCredentials(input);
    let localProxy: string | undefined;
    if (this.options.loopbackOnly) {
      const url =
        credentials.mode === "byok" ? new URL(credentials.baseUrl) : null;
      if (url?.protocol !== "http:" || url.hostname !== "127.0.0.1")
        throw new Error(
          "The offline probe requires an IPv4 loopback provider.",
        );
      // Before the SDK installs its network callback, any proxied request
      // terminates at the local mock, which never forwards traffic.
      localProxy = url.origin;
    }
    const lifetime = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
    lifetime.throwIfAborted();
    const root = resolve(
      this.options.stateDirectory ?? join(homedir(), `.${appName}`, "runtime"),
    );
    await mkdir(root, { recursive: true, mode: 0o700 });
    const home = await mkdtemp(join(root, "session-"));
    let client: CopilotClient | undefined;
    const cancel = () => {
      void client?.forceStop().catch(() => {});
    };
    try {
      lifetime.throwIfAborted();
      client = new CopilotClient({
        connection: RuntimeConnection.forStdio({
          path: this.options.cliPath,
          env: runtimeEnv(home, localProxy),
        }),
        ...(localProxy && {
          network: {
            scope: "runtime" as const,
            resolveProxy: async () => {
              throw new Error("Non-loopback network access disabled.");
            },
          },
        }),
        mode: "empty",
        baseDirectory: home,
        workingDirectory: home,
        useLoggedInUser: false,
        ...(credentials.mode === "github" && {
          gitHubToken: credentials.token,
        }),
        logLevel: "none",
      });
      lifetime.addEventListener("abort", cancel, { once: true });
      const started = performance.now();
      recordReviewMetric("runtimeStarts");
      try {
        await client.start();
      } finally {
        recordReviewMetric("runtimeStartMs", performance.now() - started);
      }
      lifetime.throwIfAborted();
      const result = await run(client, credentials, lifetime, home);
      lifetime.throwIfAborted();
      return result;
    } finally {
      lifetime.removeEventListener("abort", cancel);
      const stopping = performance.now();
      try {
        if (lifetime.aborted) await client?.forceStop();
        else await client?.stop();
      } finally {
        if (client)
          recordReviewMetric("runtimeStopMs", performance.now() - stopping);
        await rm(home, {
          recursive: true,
          force: true,
          maxRetries: 4,
          retryDelay: 100,
        });
      }
    }
  }

  private async runAgent<T>(
    input: Credentials,
    signal: AbortSignal,
    task: {
      model?: string;
      tool: typeof mockDiff;
      instruction: string;
      prompt: string;
      onText?: (text: string) => void;
      result: (content: string, model?: string) => T;
    },
  ): Promise<T> {
    return this.withClient(
      input,
      signal,
      async (client, credentials, lifetime, home) => {
        const model =
          task.model ??
          (credentials.mode === "byok" ? credentials.model : undefined);
        const creating = performance.now();
        recordReviewMetric("sdkSessions");
        const session = await client
          .createSession({
            model,
            ...(credentials.mode === "byok" && {
              provider: {
                type: credentials.provider,
                baseUrl: credentials.baseUrl,
                apiKey: credentials.apiKey,
                ...(credentials.provider === "openai" && {
                  wireApi: "completions" as const,
                }),
              },
            }),
            availableTools: [`custom:${task.tool.name}`],
            excludedTools: ["builtin:*", "mcp:*"],
            tools: [task.tool],
            toolSearch: { enabled: false },
            onPermissionRequest: () => ({
              kind: "denied-no-approval-rule-and-could-not-request-from-user",
            }),
            streaming: true,
            enableConfigDiscovery: false,
            enableFileHooks: false,
            enableSkills: false,
            enableSessionTelemetry: false,
            workingDirectory: home,
            infiniteSessions: { enabled: false },
            systemMessage: {
              mode: "replace",
              content: task.instruction,
            },
          })
          .finally(() =>
            recordReviewMetric("sessionCreateMs", performance.now() - creating),
          );
        lifetime.throwIfAborted();
        let streamed = false;
        const off = session.on("assistant.message_delta", ({ data }) => {
          if (task.onText && !lifetime.aborted && data.deltaContent) {
            streamed = true;
            task.onText(data.deltaContent);
          }
        });
        let dispatches = 0;
        let turns = 0;
        const offTurn = session.on("assistant.turn_start", () => {
          turns++;
        });
        // SDK logical dispatches may include internal reconnects/fallbacks;
        // only the provider itself can count actual HTTP requests.
        const offDispatch = session.on("model.call_finished", () => {
          dispatches++;
        });
        try {
          let prompt = task.prompt;
          for (let attempt = 0; ; attempt++) {
            recordReviewMetric("sdkSends");
            const result = await session.sendAndWait(prompt, 60_000);
            lifetime.throwIfAborted();
            if (task.onText && !streamed) {
              if (!result?.data.content)
                throw new Error("The provider returned no text.");
              task.onText?.(result.data.content);
            }
            try {
              return task.result(
                result?.data.content ?? "",
                credentials.mode === "byok"
                  ? model
                  : (result?.data.model ?? model),
              );
            } catch (error) {
              if (attempt || !(error instanceof ReviewFormatError)) throw error;
              recordReviewMetric("formatRetries");
              prompt = reviewCorrection(error.correction);
            }
          }
        } finally {
          offTurn();
          if (turns) recordReviewMetric("agentTurns", turns);
          offDispatch();
          if (dispatches) recordReviewMetric("modelDispatches", dispatches);
          off();
        }
      },
    );
  }
}
