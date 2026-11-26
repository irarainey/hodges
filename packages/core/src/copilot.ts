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
  validateCredentials,
} from "./contracts";
import type {
  CommentDraft,
  CommentTarget,
  RiskAssessment,
} from "./pull-requests";

const mockDiff = defineTool("get_pr_diff", {
  description: "Return a fixed demonstration diff, not a real repository.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  skipPermission: true,
  handler: () => "@@ -1 +1 @@\n-Hello\n+Hello, reviewer!",
});

function runtimeEnv(home: string): Record<string, string> {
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
    } = {},
  ) {}

  async draftComment(
    target: CommentTarget,
    assessment: RiskAssessment,
  ): Promise<CommentDraft | null> {
    if (assessment.level === "low") return null;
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
    const credentials = validateCredentials(input);
    const lifetime = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
    lifetime.throwIfAborted();
    const root = resolve(
      this.options.stateDirectory ?? join(homedir(), `.${appName}`, "runtime"),
    );
    await mkdir(root, { recursive: true, mode: 0o700 });
    const home = await mkdtemp(join(root, "probe-"));
    let client: CopilotClient | undefined;
    const cancel = () => {
      void client?.forceStop().catch(() => {});
    };
    try {
      lifetime.throwIfAborted();
      client = new CopilotClient({
        connection: RuntimeConnection.forStdio({
          path: this.options.cliPath,
          env: runtimeEnv(home),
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
      await client.start();
      lifetime.throwIfAborted();
      const session = await client.createSession({
        ...(credentials.mode === "byok" && {
          model: credentials.model,
          provider: {
            type: credentials.provider,
            baseUrl: credentials.baseUrl,
            apiKey: credentials.apiKey,
            ...(credentials.provider === "openai" && {
              wireApi: "completions" as const,
            }),
          },
        }),
        availableTools: ["custom:get_pr_diff"],
        excludedTools: ["builtin:*", "mcp:*"],
        tools: [mockDiff],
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
          content:
            "You are testing a connection using only a mock diff. Call get_pr_diff and describe the change in one sentence.",
        },
      });
      lifetime.throwIfAborted();
      let streamed = false;
      const off = session.on("assistant.message_delta", ({ data }) => {
        if (!lifetime.aborted && data.deltaContent) {
          streamed = true;
          onText(data.deltaContent);
        }
      });
      try {
        const result = await session.sendAndWait(
          "Test the connection using get_pr_diff.",
          60_000,
        );
        lifetime.throwIfAborted();
        if (!streamed) {
          if (!result?.data.content)
            throw new Error("The provider returned no text.");
          onText(result.data.content);
        }
      } finally {
        off();
      }
    } finally {
      lifetime.removeEventListener("abort", cancel);
      try {
        if (lifetime.aborted) await client?.forceStop();
        else await client?.stop();
      } finally {
        await rm(home, {
          recursive: true,
          force: true,
          maxRetries: 4,
          retryDelay: 100,
        });
      }
    }
  }
}
