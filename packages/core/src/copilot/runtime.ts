import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { CopilotClient, RuntimeConnection } from "@microsoft/copilot-sdk";
import { GitHubConnection } from "../auth/github-login";
import { appName } from "../config/app";
import { type Credentials, validateCredentials } from "../contracts/account";
import { type activityLog, trackWork } from "../observability/activity-log";
import { recordHandledException } from "../observability/host-diagnostics";
import { recordReviewMetric } from "../observability/review-metrics";
import {
  type ModelTimeout,
  modelAttemptTimeout,
} from "../review/models/policy";
import { ModelRetryBudget, waitForModelRetry } from "../review/models/retries";

export interface RuntimeOptions {
  activity?: ReturnType<typeof activityLog>;
  cliPath?: string;
  stateDirectory?: string;
  loopbackOnly?: boolean;
}

export type ClientTask<T> = (
  client: CopilotClient,
  credentials: Credentials,
  signal: AbortSignal,
  home: string,
  timeoutMs: number,
  attempt: {
    retryDeadline: () => Promise<number | undefined>;
    budget: ModelRetryBudget;
    activity: RuntimeOptions["activity"];
  },
) => Promise<T>;
export type UseClient = <T>(task: ClientTask<T>) => Promise<T>;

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

// One owner per invocation, never looked up by token, repository or process.
export async function withCopilotRuntime<T>(
  options: RuntimeOptions,
  input: Credentials,
  signal: AbortSignal,
  work: (use: UseClient) => Promise<T>,
  limit: ModelTimeout,
): Promise<T> {
  signal.throwIfAborted();
  const credentials = validateCredentials(
    input instanceof GitHubConnection
      ? { mode: "github", token: await input.currentToken() }
      : input,
  );
  const runtimes = new Set<ReturnType<typeof reviewRuntime>>();
  let closed = false;
  async function use<R>(task: ClientTask<R>) {
    if (closed) throw new Error("This review runtime is closed.");
    signal.throwIfAborted();
    // A hard assessment deadline stops the process, so only reuse idle runtimes.
    let runtime = Array.from(runtimes).find(
      (r) => !r.lifetime.aborted && !r.busy,
    );
    if (!runtime) {
      runtime = reviewRuntime(options, credentials, signal, limit);
      runtimes.add(runtime);
    }
    try {
      return await runtime.use(task);
    } finally {
      if (runtime.lifetime.aborted) {
        await runtime.close();
        runtimes.delete(runtime);
      }
    }
  }
  let result: T;
  try {
    result = await work(use);
  } finally {
    closed = true;
    await Promise.all(Array.from(runtimes, (r) => r.close()));
  }
  signal.throwIfAborted();
  for (const runtime of runtimes) runtime.lifetime.throwIfAborted();
  return result;
}

function reviewRuntime(
  options: RuntimeOptions,
  credentials: Credentials,
  signal: AbortSignal,
  limit: ModelTimeout,
) {
  const cancel = new AbortController();
  const lifetime = AbortSignal.any([signal, cancel.signal]);
  let home: string | undefined;
  let client: CopilotClient | undefined;
  let starting: ReturnType<typeof start> | undefined;
  let forced: Promise<void> | undefined;
  const active = new Set<Promise<unknown>>();

  async function start() {
    let localProxy: string | undefined;
    if (options.loopbackOnly) {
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
    const root = resolve(
      options.stateDirectory ?? join(homedir(), `.${appName}`, "runtime"),
    );
    await mkdir(root, { recursive: true, mode: 0o700 });
    lifetime.throwIfAborted();
    home = await mkdtemp(join(root, "session-"));
    lifetime.throwIfAborted();
    client = new CopilotClient({
      runtime: RuntimeConnection.forSpawnedStdio({
        path: options.cliPath,
        env: runtimeEnv(home, localProxy),
        baseDirectory: home,
        workingDirectory: home,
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
      github: {
        useLoggedInUser: false,
        ...(credentials.mode === "github" && { token: credentials.token }),
      },
      observability: { logLevel: "none" },
    });
    const started = performance.now();
    recordReviewMetric("runtimeStarts");
    try {
      await client.start();
    } finally {
      recordReviewMetric("runtimeStartMs", performance.now() - started);
    }
    return { client, home };
  }

  function forceStop() {
    if (!client) return;
    forced ??= client.forceStop();
    // The owner's finally block awaits this, including process exit.
    void forced.catch(() => {});
  }

  async function stop() {
    try {
      if (client && !forced) {
        const errors = await client.stop();
        if (errors.length) {
          for (const error of errors)
            recordHandledException("model-shutdown", error);
          forceStop();
        }
      }
    } catch (error) {
      forceStop();
      throw error;
    } finally {
      await forced;
    }
  }

  async function assess<R>(task: ClientTask<R>) {
    lifetime.throwIfAborted();
    const budget = ModelRetryBudget.current();
    let deadline: AbortSignal;
    const timeout = () => cancel.abort(deadline.reason);
    const arm = () => {
      const ms = modelAttemptTimeout(limit, budget.used);
      deadline = AbortSignal.timeout(ms);
      deadline.addEventListener("abort", timeout, { once: true });
      return ms;
    };
    const retire = () => deadline.removeEventListener("abort", timeout);
    const retryDeadline = async () => {
      lifetime.throwIfAborted();
      if (!budget.takeRetry()) return;
      retire();
      await waitForModelRetry(budget.used - 1, lifetime);
      lifetime.throwIfAborted();
      return arm();
    };
    const timeoutMs = arm();
    try {
      starting ??= trackWork(
        options.activity,
        "startModelRuntime",
        lifetime,
        start,
      ).catch((error) => {
        cancel.abort(error);
        throw error;
      });
      const ready = await starting;
      lifetime.throwIfAborted();
      const result = await task(
        ready.client,
        credentials,
        lifetime,
        ready.home,
        timeoutMs,
        { retryDeadline, budget, activity: options.activity },
      );
      lifetime.throwIfAborted();
      return result;
    } catch (error) {
      lifetime.throwIfAborted();
      throw error;
    } finally {
      retire();
    }
  }

  async function use<R>(task: ClientTask<R>) {
    const assessment = assess(task);
    active.add(assessment);
    try {
      return await assessment;
    } finally {
      active.delete(assessment);
    }
  }

  lifetime.addEventListener("abort", forceStop, { once: true });
  async function close() {
    if (active.size) {
      cancel.abort();
      await Promise.allSettled(active);
    }
    const stopping = performance.now();
    try {
      await stop();
    } finally {
      lifetime.removeEventListener("abort", forceStop);
      if (client)
        recordReviewMetric("runtimeStopMs", performance.now() - stopping);
      if (home)
        await rm(home, {
          recursive: true,
          force: true,
          maxRetries: 4,
          retryDelay: 100,
        });
    }
  }
  let closing: Promise<void> | undefined;
  return {
    lifetime,
    get busy() {
      return active.size > 0;
    },
    use,
    close: () => (closing ??= close()),
  };
}
