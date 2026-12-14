import { diagnosticLine } from "@workspace/core/activity-log";
import {
  RepositoryAccessError,
  RepositoryRateLimitError,
  ReviewSupersededError,
  repositoryErrorReply,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { expect, it } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { IpcApiClient } from "../../../web/src/api/ipc";
import { channels } from "../../src/ipc/channels";
import { bridge, mock } from "./bridge-fixture";

it("turns safe host failure replies into caller errors without a rejected Electron handler", async () => {
  mock.invoke.mockResolvedValue({
    desktopError: "Cannot save diagnostic settings.",
  });
  await expect(
    bridge.updateDiagnostics(true, "private-folder"),
  ).rejects.toThrow("Cannot save diagnostic settings.");
});

it("delivers the repository access explanation without Electron's invoke-error prefix and permits retry", async () => {
  const input = {
    url: "https://github.com/example/project",
    auth: "github",
  } as const;
  const message = "GitHub denied access to pull requests (HTTP 403).";
  const api = new IpcApiClient(bridge);
  mock.invoke
    .mockResolvedValueOnce({
      error: message,
      providerStatus: 403,
      reconnect: true,
    })
    .mockResolvedValueOnce({ value: input.url });
  const denied = api.connectRepository(input);
  await expect(denied).rejects.toBeInstanceOf(RepositoryAccessError);
  await expect(denied).rejects.toMatchObject({ message, status: 403 });
  await expect(api.connectRepository(input)).resolves.toBe(input.url);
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
  mock.invoke.mockResolvedValueOnce({
    error: "Rate limited",
    retryAfterMs: 120_000,
  });
  await expect(api.listPullRequests("repo", 1)).rejects.toBeInstanceOf(
    RepositoryRateLimitError,
  );
});

it("keeps the PR validation code across preload and ignores unrecognised error codes", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  mock.invoke
    .mockResolvedValueOnce({
      error: "private-message",
      code: "HODGES-PR-INVALID-DETAILS",
    })
    .mockResolvedValueOnce({ error: "private-message", code: "private-code" });
  await expect(api.getPullDetails("private-repo", 7)).rejects.toThrow(
    "unexpected pull request details",
  );
  await expect(api.getPullDetails("private-repo", 7)).rejects.toThrow(
    "private-message",
  );
  const failed = records
    .filter((record) => record.outcome === "failed")
    .map((record) => diagnosticLine(record));
  expect(failed[0]).toContain(
    "(unexpected-pr-details) code=HODGES-PR-INVALID-DETAILS",
  );
  expect(failed[1]).not.toContain("code=");
  expect(failed.join("")).not.toContain("private-");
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

it("preserves a superseded review across IPC without logging the repository", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  mock.invoke.mockResolvedValue(
    repositoryErrorReply(new ReviewSupersededError()),
  );
  await expect(
    api.summarisePull("private-repo", 7, new AbortController().signal),
  ).rejects.toBeInstanceOf(ReviewSupersededError);
  expect(records.at(-1)).toMatchObject({
    outcome: "failed",
    reason: "review-superseded",
  });
  expect(JSON.stringify(records)).not.toContain("private-repo");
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

it("deletes a history entry through the chat bridge without putting its identifiers into diagnostics", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const url = "https://github.com/private-example/private-repository";
  const request = {
    action: "deleteHistory",
    id: crypto.randomUUID(),
    expectedUpdatedAt: 12345,
  } as const;
  const ack = { deletedId: request.id };
  mock.invoke
    .mockResolvedValueOnce({ value: ack })
    .mockResolvedValueOnce({ error: "private-error" });
  await expect(api.reviewChat(url, 78641, request)).resolves.toEqual(ack);
  expect(mock.invoke).toHaveBeenLastCalledWith(channels.reviewChat, {
    url,
    number: 78641,
    request,
  });
  await expect(api.reviewChat(url, 78641, request)).rejects.toThrow(
    "private-error",
  );
  expect(
    records.filter((r) => r.action === "deleteHistory").map((r) => r.outcome),
  ).toEqual(["started", "completed", "started", "failed"]);
  expect(JSON.stringify(records)).not.toContain(request.id);
  expect(JSON.stringify(records)).not.toMatch(/private-|78641/);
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
    overviewCurrent: true,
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
