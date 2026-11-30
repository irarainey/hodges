import { EventEmitter } from "node:events";
import type { DesktopBridge } from "@workspace/core/contracts";
import {
  RepositoryAccessError,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { IpcApiClient } from "../../web/src/api/ipc";
import { channels } from "../src/channels";

const mock = vi.hoisted(() => ({
  expose: vi.fn(),
  invoke: vi.fn(),
  send: vi.fn(),
}));
const events = new EventEmitter();
vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: mock.expose },
  ipcRenderer: Object.assign(events, { invoke: mock.invoke, send: mock.send }),
}));
await import("../src/preload");
const bridge = mock.expose.mock.calls[0]?.[1] as DesktopBridge;
afterEach(() => {
  mock.invoke.mockReset();
  mock.send.mockReset();
});

it("delivers the repository access explanation without Electron's invoke-error prefix and permits retry", async () => {
  const input = {
    url: "https://github.com/example/project",
    auth: "github",
  } as const;
  const message = "GitHub denied access to pull requests (HTTP 403).";
  mock.invoke
    .mockResolvedValueOnce({ error: message })
    .mockResolvedValueOnce({ value: input.url });
  await expect(bridge.connectRepository(input)).rejects.toMatchObject({
    message,
  });
  await expect(bridge.connectRepository(input)).resolves.toBe(input.url);
  expect(mock.invoke).toHaveBeenLastCalledWith(
    channels.connectRepository,
    input,
  );
});

it("preserves the recovery action across the desktop queue bridge", async () => {
  const api = new IpcApiClient(bridge);
  mock.invoke
    .mockResolvedValueOnce({ error: "Access denied", reconnect: true })
    .mockResolvedValueOnce({ error: "Offline" })
    .mockResolvedValueOnce({ value: null });
  await expect(api.listPullRequests("repo", 1)).rejects.toBeInstanceOf(
    RepositoryAccessError,
  );
  await expect(api.getOpenPull("repo", 7)).rejects.not.toBeInstanceOf(
    RepositoryAccessError,
  );
  await expect(api.getOpenPull("repo", 7)).resolves.toBeNull();
});

it("preserves stale-file recovery across desktop preview and review requests", async () => {
  const api = new IpcApiClient(bridge);
  const signal = new AbortController().signal;
  mock.invoke.mockResolvedValue({ error: "Diff changed", staleFileDiff: true });
  await expect(
    api.getFileChange("repo", 7, "file.ts", signal),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  await expect(
    api.summarisePull("repo", 7, signal, {
      path: "file.ts",
      fingerprint: "old",
    }),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
});

it("sends a chat question through the named bridge and unwraps safe host errors", async () => {
  const api = new IpcApiClient(bridge);
  const request = {
    action: "ask",
    id: crypto.randomUUID(),
    question: "Why?",
    expectedTurns: 0,
  } as const;
  const result = {
    thread: {
      id: request.id,
      label: "PR review",
      updatedAt: 1,
      reviewSummary: "Changed a label.",
      turns: [{ question: "Why?", answer: "For clarity." }],
    },
  };
  mock.invoke
    .mockResolvedValueOnce({ value: result })
    .mockResolvedValueOnce({ error: "Review chat is unavailable." });
  await expect(api.reviewChat("repo", 7, request)).resolves.toEqual(result);
  expect(mock.invoke).toHaveBeenCalledWith(channels.reviewChat, {
    url: "repo",
    number: 7,
    request,
  });
  await expect(api.reviewChat("repo", 7, request)).rejects.toThrow(
    "Review chat is unavailable.",
  );
});

it("handles a pre-aborted renderer signal without sending IPC", async () => {
  await expect(
    bridge.testConnection(vi.fn(), (abort) => abort()),
  ).rejects.toThrow();
  expect(mock.invoke).not.toHaveBeenCalled();
  expect(mock.send).not.toHaveBeenCalled();
  expect(events.listenerCount(channels.text)).toBe(0);
});

it("sends a cloneable line selection on both the initial desktop request and retry", async () => {
  const api = new IpcApiClient(bridge);
  const lines = {
    path: "label.ts",
    revision: "revision",
    fingerprint: "a".repeat(64),
    side: "unified",
    start: 2,
    end: 4,
  } as const;
  const request = {
    action: "lines",
    selection: new Proxy(lines, {}),
    model: "primary",
  } as const;
  const thread = {
    id: crypto.randomUUID(),
    lineRevision: lines.revision,
    label: "label.ts",
    updatedAt: 1,
    reviewSummary: "Selected lines",
    turns: [],
  };
  let attempts = 0;
  mock.invoke.mockImplementation(async (channel, payload) => {
    const cloned = structuredClone(payload);
    expect(channel).toBe(channels.reviewChat);
    expect(cloned.request).toEqual({
      action: "lines",
      selection: lines,
      model: "primary",
    });
    return ++attempts === 1
      ? { error: "Temporarily offline" }
      : { value: { thread } };
  });
  await expect(api.reviewChat("repo", 7, request)).rejects.toThrow(
    "Temporarily offline",
  );
  await expect(api.reviewChat("repo", 7, request)).resolves.toEqual({ thread });
});

it("routes chat deltas to their own request and removes the listener after an error", async () => {
  const onText = vi.fn();
  mock.invoke.mockImplementationOnce(async (_, { streamId }) => {
    events.emit(channels.chatText, {}, "another request", "wrong reply");
    events.emit(channels.chatText, {}, streamId, "A partial reply");
    events.emit(channels.chatText, {}, "another request", null);
    events.emit(channels.chatText, {}, streamId, null);
    return { error: "Connection lost" };
  });
  const result = new IpcApiClient(bridge).reviewChat(
    "repo",
    7,
    {
      action: "ask",
      id: crypto.randomUUID(),
      question: "Why?",
      expectedTurns: 0,
    },
    onText,
  );
  expect(onText.mock.calls.flat()).toEqual(["A partial reply", null]);
  await expect(result).rejects.toThrow("Connection lost");
  expect(events.listenerCount(channels.chatText)).toBe(0);
});

it("sends an explicit commit selection through IPC and accepts its aggregate review", async () => {
  const commit = "e".repeat(40);
  const report = {
    revision: commit,
    summary: "Updates the label.\n\nOnly the displayed text changes.",
    level: "low",
    scores: fixtureScores(1),
  };
  mock.invoke.mockResolvedValue({ value: report });
  const api = new IpcApiClient(bridge);
  await expect(
    api.summarisePull("repo", 7, new AbortController().signal, { commit }),
  ).resolves.toEqual(report);
  expect(mock.invoke).toHaveBeenCalledWith(
    channels.summarisePull,
    expect.objectContaining({ number: 7, commit }),
  );
  expect(mock.invoke.mock.calls[0][1]).not.toHaveProperty("file");
});

it("accepts a file result through the bridge but rejects it as the terminal PR review", async () => {
  const api = new IpcApiClient(bridge);
  const signal = new AbortController().signal;
  const file = {
    summary:
      "Corrects the displayed label.\n\nThe button still performs the same action.",
    level: "low",
    scores: fixtureScores(1),
    findings: [],
  };
  mock.invoke.mockResolvedValue({ value: file });
  await expect(
    api.summarisePull("repo", 7, signal, {
      path: "label.ts",
      fingerprint: "a",
    }),
  ).resolves.toEqual(file);
  await expect(api.summarisePull("repo", 7, signal)).rejects.toThrow(
    "Invalid review result",
  );
});

it("cancels the old file preview and overview without delivering a late result to the new selection", async () => {
  const api = new IpcApiClient(bridge);
  const url = "https://github.com/example/project";
  const old = new AbortController();
  const replies: ((reply: unknown) => void)[] = [];
  mock.invoke.mockImplementation(
    () => new Promise((resolve) => replies.push(resolve)),
  );
  const preview = api.getFileChange(url, 7, "old.ts", old.signal);
  const file = { path: "old.ts", fingerprint: "f".repeat(64) };
  const overview = api.summarisePull(
    url,
    7,
    old.signal,
    file,
    "test-model",
    "long",
  );
  old.abort();
  expect(mock.send.mock.calls).toEqual(
    mock.invoke.mock.calls.map(([, input]) => [channels.cancel, input.id]),
  );
  expect(mock.invoke.mock.calls[1]).toEqual([
    channels.summarisePull,
    {
      url,
      number: 7,
      file,
      model: "test-model",
      length: "long",
      id: expect.any(String),
    },
  ]);
  const next = api.getFileChange(
    url,
    7,
    "new.ts",
    new AbortController().signal,
  );
  replies[2]({
    value: {
      kind: "unavailable",
      path: "new.ts",
      reason: "Binary",
      status: "added",
    },
  });
  await expect(next).resolves.toMatchObject({ path: "new.ts" });
  replies[0]({ value: "stale diff" });
  replies[1]({ value: "stale assessment" });
  await expect(preview).rejects.toMatchObject({ name: "AbortError" });
  await expect(overview).rejects.toMatchObject({ name: "AbortError" });
});

it("forwards only this request's text, drops events after cancel, and removes its listener", async () => {
  let fail = () => {};
  mock.invoke.mockReturnValue(
    new Promise<void>((_, reject) => {
      fail = () => reject(new Error("cancelled"));
    }),
  );
  const onText = vi.fn();
  const registerCancel = vi.fn<(abort: () => void) => void>();
  const done = bridge.testConnection(onText, registerCancel);
  const id = mock.invoke.mock.calls[0]?.[1];
  events.emit(channels.text, {}, "different", "ignored");
  events.emit(channels.text, {}, id, "hello");
  const abort = registerCancel.mock.calls[0]?.[0];
  abort?.();
  abort?.();
  events.emit(channels.text, {}, id, "late");
  fail();
  await expect(done).rejects.toThrow();
  expect(onText.mock.calls).toEqual([["hello"]]);
  expect(mock.send.mock.calls).toEqual([[channels.cancel, id]]);
  expect(events.listenerCount(channels.text)).toBe(0);
});

it("delivers only matching review progress and removes the listener on cancellation", async () => {
  const api = new IpcApiClient(bridge);
  let finish!: (reply: unknown) => void;
  mock.invoke.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const controller = new AbortController();
  const onProgress = vi.fn();
  const done = api.summarisePull(
    "repo",
    1,
    controller.signal,
    undefined,
    undefined,
    "long",
    { concurrency: 2, snapshot: "fixture", resumeDescription: "a".repeat(64) },
    onProgress,
  );
  const input = mock.invoke.mock.calls[0][1];
  expect(input).toMatchObject({
    stream: true,
    concurrency: 2,
    snapshot: "fixture",
    resumeDescription: "a".repeat(64),
  });
  const event = {
    kind: "checking-description",
    key: input.resumeDescription,
    report: {
      level: "low",
      scores: fixtureScores(1),
      summary: "Changes restart handling.\n\nInterrupted jobs now resume.",
    },
  };
  events.emit(channels.progress, {}, "other", event);
  events.emit(channels.progress, {}, input.id, event);
  controller.abort();
  events.emit(channels.progress, {}, input.id, event);
  finish({ value: {} });
  await expect(done).rejects.toMatchObject({ name: "AbortError" });
  expect(onProgress.mock.calls).toEqual([[event]]);
  expect(events.listenerCount(channels.progress)).toBe(0);
});
