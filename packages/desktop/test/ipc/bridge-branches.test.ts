import { StaleFileDiffError } from "@workspace/core/repositories";
import { expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { IpcApiClient } from "../../../web/src/api/ipc";
import { channels } from "../../src/ipc/channels";
import { bridge, events, mock } from "./bridge-fixture";

const url = "https://gitlab.com/private-owner/private-repo";

it("checks the generated title and bullets and cancels its own IPC request", async () => {
  const api = new IpcApiClient(bridge);
  const controller = new AbortController();
  const revision = "a".repeat(64);
  const generate = () =>
    api.generatePullDraft(url, "private-branch", revision, controller.signal);
  const draft = { title: "Keep drafts", bullets: ["Restore edits."] };
  mock.invoke
    .mockResolvedValueOnce({ value: draft })
    .mockResolvedValueOnce({ value: { ...draft, title: "Bad\ntitle" } })
    .mockResolvedValueOnce({ value: { ...draft, bullets: [] } })
    .mockResolvedValueOnce({ value: draft });
  await expect(generate()).resolves.toEqual(draft);
  await expect(generate()).rejects.toThrow("Invalid request title");
  await expect(generate()).rejects.toThrow("description");
  const pending = generate();
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  const id = mock.invoke.mock.lastCall?.[1].id;
  expect(mock.invoke).toHaveBeenLastCalledWith(
    channels.generatePullDraft,
    expect.objectContaining({ url, branch: "private-branch", revision, id }),
  );
  expect(mock.send.mock.calls).toEqual([[channels.cancel, id]]);
});

it("returns only a validated branch tip from the cancellable display-read channel", async () => {
  const api = new IpcApiClient(bridge);
  const head = "f".repeat(64),
    signal = new AbortController().signal;
  mock.invoke
    .mockResolvedValueOnce({ value: { head, mayRestore: true } })
    .mockResolvedValueOnce({ value: "private-message" });
  const read = () => api.getBranchHead(url, "private-branch", signal);
  await expect(read()).resolves.toEqual({ head, mayRestore: true });
  expect(mock.invoke).toHaveBeenCalledWith(channels.getBranchHead, {
    url,
    branch: "private-branch",
    id: expect.any(String),
  });
  await expect(read()).rejects.toThrow("Invalid branch tip");
});

it("validates branch replies, preserves stale errors, and cancels only the selected branch review", async () => {
  const logs = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const branch = "private-branch",
    revision = "a".repeat(64);
  const controller = new AbortController();
  const page = { branches: [branch], more: false, defaultBranch: "main" };
  mock.invoke
    .mockResolvedValueOnce({ value: page })
    .mockResolvedValueOnce({ value: page })
    .mockResolvedValueOnce({ error: "private-error", staleFileDiff: true });
  await expect(
    api.listBranches(url, "private/cursor+=", controller.signal),
  ).resolves.toEqual(page);
  await expect(
    api.getBranchComparison(url, branch, controller.signal),
  ).rejects.toThrow("Invalid branch comparison");
  const review = () =>
    api.reviewBranch(
      url,
      branch,
      revision,
      controller.signal,
      "private-model",
      "short",
    );
  await expect(review()).rejects.toBeInstanceOf(StaleFileDiffError);
  let release!: () => void;
  mock.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ value: {} });
      }),
  );
  const pending = review();
  controller.abort();
  release();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  const id = mock.invoke.mock.lastCall?.[1].id;
  expect(mock.send.mock.calls).toEqual([[channels.cancel, id]]);
  expect(mock.invoke.mock.calls).toMatchObject([
    [channels.listBranches, { url, page: "private/cursor+=" }],
    [channels.getBranchComparison, { url, branch }],
    [channels.reviewBranch, { url, branch, revision }],
    [
      channels.reviewBranch,
      { id, url, branch, revision, model: "private-model", length: "short" },
    ],
  ]);
  expect(
    logs
      .map(({ action, outcome }) => [action, outcome])
      .filter(([_, outcome]) => outcome !== "started"),
  ).toEqual([
    ["listBranches", "completed"],
    ["getBranchComparison", "failed"],
    ["reviewBranch", "failed"],
    ["reviewBranch", "cancelled"],
  ]);
  expect(JSON.stringify(logs)).not.toMatch(/private-|a{64}/);
  expect(JSON.stringify(logs)).not.toContain(id);
});

it("routes live branch progress by request and revision and requires a valid terminal reply", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const revision = "a".repeat(64),
    controller = new AbortController();
  const onProgress = vi.fn();
  const review = () =>
    api.reviewBranch(
      url,
      "private-branch",
      revision,
      controller.signal,
      "private-model",
      "short",
      { overviewOnly: true },
      onProgress,
    );
  const progress = { kind: "synthesis", revision };
  const result = {
    revision,
    files: [],
    overview: {
      level: "low",
      scores: fixtureScores(1),
      summary: "Private summary.",
    },
  };
  mock.invoke.mockImplementationOnce(async (_, input) => {
    events.emit(channels.progress, "another-request", progress);
    events.emit(channels.progress, input.id, progress);
    events.emit(channels.progress, input.id, {
      ...progress,
      revision: "b".repeat(64),
    });
    return { value: result };
  });
  await expect(review()).rejects.toThrow("Invalid branch review progress");
  expect(onProgress).toHaveBeenCalledExactlyOnceWith(progress);
  expect(events.listenerCount(channels.progress)).toBe(0);
  let release!: () => void;
  mock.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ value: result });
      }),
  );
  const pending = review();
  const id = mock.invoke.mock.lastCall?.[1].id;
  controller.abort();
  events.emit(channels.progress, id, progress);
  release();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(mock.send).toHaveBeenCalledExactlyOnceWith(channels.cancel, id);
  expect(onProgress).toHaveBeenCalledOnce();
  expect(events.listenerCount(channels.progress)).toBe(0);
  expect(
    records
      .filter((r) => r.outcome !== "started")
      .map((r) => [r.action, r.outcome]),
  ).toEqual([
    ["reviewBranchOverview", "failed"],
    ["reviewBranchOverview", "cancelled"],
  ]);
  expect(JSON.stringify(records)).not.toMatch(/private-|a{64}|b{64}/);
});

it("validates the selected file and rejects malformed cached reports before displaying them", async () => {
  const api = new IpcApiClient(bridge);
  const branch = "private-branch",
    path = "private-file.ts",
    revision = "a".repeat(64);
  const signal = new AbortController().signal;
  const file = {
    path,
    fingerprint: "private-fingerprint",
    report: {
      level: "low",
      scores: fixtureScores(1),
      summary: "Private summary.",
      findings: [],
    },
  };
  const progress = vi.fn();
  const calls = { kind: "model-calls", running: 2, queued: 1, revision };
  const readFile = () =>
    api.reviewBranchFile(
      url,
      branch,
      revision,
      path,
      signal,
      "private-model",
      "short",
      progress,
    );
  mock.invoke
    .mockResolvedValueOnce({ value: { ...file, path: "private-other.ts" } })
    .mockImplementationOnce(async (_, input) => {
      events.emit(channels.progress, input.id, calls);
      return { value: file };
    });
  await expect(readFile()).rejects.toThrow("Invalid branch file review");
  await expect(readFile()).resolves.toEqual(file);
  expect(progress).toHaveBeenCalledExactlyOnceWith(calls);
  expect(events.listenerCount(channels.progress)).toBe(0);
  expect(mock.invoke).toHaveBeenLastCalledWith(channels.reviewBranchFile, {
    url,
    branch,
    revision,
    path,
    model: "private-model",
    length: "short",
    stream: true,
    id: expect.any(String),
  });
  const comparison = {
    branch,
    defaultBranch: "main",
    head: "a".repeat(40),
    base: "b".repeat(40),
    mergeBase: "c".repeat(40),
    revision,
    files: {
      items: [
        {
          path,
          status: "added",
          partial: false,
          fingerprint: file.fingerprint,
        },
      ],
      truncated: false,
    },
    commits: { items: [], truncated: false },
  };
  const read = () =>
    api.getBranchComparison(url, branch, signal, "private-model", "short");
  mock.invoke
    .mockResolvedValueOnce({ value: comparison })
    .mockResolvedValueOnce({
      value: { ...comparison, cached: { files: [file] } },
    })
    .mockResolvedValueOnce({
      value: {
        ...comparison,
        cached: { files: [{ ...file, fingerprint: "wrong" }] },
      },
    })
    .mockResolvedValueOnce({
      value: {
        ...comparison,
        cached: { files: [file], overview: file.report },
      },
    });
  await expect(read()).resolves.toEqual(comparison);
  await expect(read()).resolves.toMatchObject({ cached: { files: [file] } });
  await expect(read()).rejects.toThrow("Invalid cached branch review");
  await expect(read()).rejects.toThrow("Invalid cached branch review");
  expect(mock.invoke).toHaveBeenLastCalledWith(
    channels.getBranchComparison,
    expect.objectContaining({
      url,
      branch,
      model: "private-model",
      length: "short",
    }),
  );
});
