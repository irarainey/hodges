import type { CopilotClient } from "@microsoft/copilot-sdk";
import type { Credentials } from "../contracts/account";
import { recordHandledException } from "../observability/host-diagnostics";
import { connectionPrompt } from "../prompts/builder";
import {
  connectionAttemptTimeoutMs,
  modelListAttemptTimeoutMs,
} from "../review/models/policy";
import {
  isReviewInterruption,
  ModelRetryBudget,
  reviewFailureKind,
  waitForModelRetry,
} from "../review/models/retries";
import {
  type ClientTask,
  type RuntimeOptions,
  withCopilotRuntime,
} from "./runtime";
import { mockDiff, sessionTask } from "./session";

async function setupCall<T>(
  options: RuntimeOptions,
  input: Credentials,
  signal: AbortSignal,
  firstTimeoutMs: number,
  task: ClientTask<T>,
  canReplay = () => true,
) {
  const budget = new ModelRetryBudget();
  for (;;) {
    try {
      return await budget.run(() =>
        withCopilotRuntime(
          options,
          input,
          signal,
          (use) => use(task),
          firstTimeoutMs,
        ),
      );
    } catch (error) {
      signal.throwIfAborted();
      if (
        !canReplay() ||
        isReviewInterruption(error) ||
        reviewFailureKind(error) === "permanent" ||
        !budget.takeRetry()
      )
        throw error;
      recordHandledException("model-attempt", error);
      await waitForModelRetry(budget.used - 1, signal, error);
    }
  }
}

export function probeConnection(
  options: RuntimeOptions,
  input: Credentials,
  onText: (text: string) => void,
  signal: AbortSignal,
) {
  // The probe stream cannot reset text the user has already seen.
  let published = false;
  return setupCall(
    options,
    input,
    signal,
    connectionAttemptTimeoutMs,
    sessionTask({
      tool: mockDiff,
      ...connectionPrompt,
      onText: (text) => {
        published = true;
        onText(text);
      },
      result: () => undefined,
    }),
    () => !published,
  );
}

export async function enabledModels(client: CopilotClient) {
  return (await client.listModels())
    .filter(({ policy }) => !policy || policy.state === "enabled")
    .map(({ id, name, provider }) => ({
      id,
      name,
      ...(provider?.label && { provider: provider.label }),
    }));
}

export function discoverModels(
  options: RuntimeOptions,
  input: Credentials,
  signal: AbortSignal,
) {
  return setupCall(
    options,
    input,
    signal,
    modelListAttemptTimeoutMs,
    enabledModels,
  );
}
