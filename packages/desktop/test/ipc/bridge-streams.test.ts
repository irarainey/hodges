import { expect, it, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import {
  inlineComment,
  inlineCommentRevision,
} from "../../../core/test/fixtures/inline-comment";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { IpcApiClient } from "../../../web/src/api/ipc";
import { channels } from "../../src/ipc/channels";
import { bridge, events, mock } from "./bridge-fixture";

it("only shows live wording and saved overviews for the active details request and cancels that IPC read by id", async () => {
  const shown = vi.fn();
  const wording = {
    title: "private-title",
    description: "private-description",
    savedOverview: {
      summary: "A private-overview.",
      level: "low",
      scores: fixtureScores(1),
      sources: {
        revision: "private-comparison",
        sections: [{ paths: ["private-worker.ts"] }],
      },
    },
  };
  const controller = new AbortController();
  const api = loggedWebClient(new IpcApiClient(bridge));
  const records = captureActivity(webActivity);
  let finish!: () => void;
  mock.invoke.mockImplementationOnce((_, { id }) => {
    events.emit(channels.detailPreview, "another-request", wording);
    events.emit(channels.detailPreview, id, wording);
    return new Promise((resolve) => {
      finish = () => resolve({ value: {} });
    });
  });
  const pending = api.getPullDetails(
    "private-repo",
    874532,
    undefined,
    undefined,
    controller.signal,
    shown,
  );
  expect(shown).toHaveBeenCalledExactlyOnceWith(wording);
  const id = mock.invoke.mock.calls[0][1].id;
  controller.abort();
  events.emit(channels.detailPreview, id, wording);
  finish();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(mock.send.mock.calls).toEqual([[channels.cancel, id]]);
  expect(events.listenerCount(channels.detailPreview)).toBe(0);
  expect(shown).toHaveBeenCalledOnce();
  expect(records.map((r) => r.outcome)).toEqual(["started", "cancelled"]);
  expect(JSON.stringify(records)).not.toMatch(/private-|874532/);
});

it("preserves and validates overview sources across the IPC review boundary without logging their paths", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const report = {
    summary: "Jobs resume after a restart.",
    scores: fixtureScores(0),
    level: "ok",
    sources: {
      revision: "private-comparison",
      sections: [{ paths: ["private-worker.ts"] }],
    },
  };
  mock.invoke.mockResolvedValueOnce({ value: report });
  await expect(
    api.summarisePull("private-repo", 73466, new AbortController().signal),
  ).resolves.toMatchObject(report);
  mock.invoke.mockResolvedValueOnce({
    value: { ...report, sources: { ...report.sources, sections: [] } },
  });
  await expect(
    api.summarisePull("private-repo", 73466, new AbortController().signal),
  ).rejects.toThrow("Invalid review result.");
  expect(records.map(({ outcome }) => outcome)).toEqual([
    "started",
    "completed",
    "started",
    "failed",
  ]);
  expect(JSON.stringify(records)).not.toMatch(/private-|73466/);
});

it("refreshes the PR list with previews explicitly disabled when no callback is supplied", async () => {
  const api = new IpcApiClient(bridge);
  const page = { items: [], more: false };
  mock.invoke.mockResolvedValueOnce({ value: page });
  await expect(api.listPullRequests("repo", 1)).resolves.toEqual(page);
  expect(mock.invoke).toHaveBeenCalledWith(
    channels.listPullRequests,
    expect.objectContaining({ stream: false }),
  );
});

it("delivers only the current list preview and never completes an aborted page", async () => {
  const api = new IpcApiClient(bridge);
  const controller = new AbortController();
  const preview = vi.fn();
  const page = {
    items: [
      {
        number: 7,
        title: "private-title",
        author: "A",
        source: "work",
        target: "main",
      },
    ],
    more: false,
  };
  let release!: () => void;
  mock.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ value: page });
      }),
  );
  const pending = api.listPullRequests(
    "repo",
    1,
    undefined,
    undefined,
    controller.signal,
    preview,
  );
  const { id, stream } = mock.invoke.mock.calls[0][1];
  expect(stream).toBe(true);
  events.emit(channels.listPreview, "another", page);
  events.emit(channels.listPreview, id, page);
  controller.abort();
  events.emit(channels.listPreview, id, page);
  release();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(mock.send).toHaveBeenCalledWith(channels.cancel, id);
  expect(preview.mock.calls).toEqual([[page]]);
  expect(events.listenerCount(channels.listPreview)).toBe(0);
});

it("reports renderer rejection of malformed progress even when main returns a valid result", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  mock.invoke.mockImplementationOnce(async (_, input) => {
    events.emit(channels.progress, input.id, { kind: "private-event" });
    return {
      value: {
        level: "low",
        scores: fixtureScores(1),
        summary: "First paragraph.\n\nSecond paragraph.",
      },
    };
  });
  await expect(
    api.summarisePull(
      "private-repo",
      1,
      new AbortController().signal,
      undefined,
      undefined,
      undefined,
      {},
      vi.fn(),
    ),
  ).rejects.toThrow("Invalid review event");
  expect(records.map(({ outcome }) => outcome)).toEqual(["started", "failed"]);
  expect(JSON.stringify(records)).not.toContain("private-");
});

it("handles a pre-aborted renderer signal without sending IPC", async () => {
  await expect(
    bridge.testConnection(vi.fn(), (abort) => abort()),
  ).rejects.toThrow();
  expect(mock.invoke).not.toHaveBeenCalled();
  expect(mock.send).not.toHaveBeenCalled();
  expect(events.listenerCount(channels.text)).toBe(0);
});

it("validates description image replies and logs only the preview outcome", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const read = (fresh?: boolean) =>
    api.getDescriptionImage(
      "https://github.com/private-org/private-repo",
      88572,
      "private-key",
      new AbortController().signal,
      fresh,
    );
  mock.invoke.mockResolvedValueOnce({
    value: "data:image/gif;base64,R0lGODdh",
  });
  expect(await read()).toBe("data:image/gif;base64,R0lGODdh");
  expect(mock.invoke).toHaveBeenCalledWith(
    channels.getDescriptionImage,
    expect.objectContaining({ number: 88572, key: "private-key" }),
  );
  mock.invoke.mockResolvedValueOnce({ value: "https://private-media.example" });
  await expect(read(true)).rejects.toThrow("Invalid description image");
  expect(mock.invoke).toHaveBeenLastCalledWith(
    channels.getDescriptionImage,
    expect.objectContaining({ fresh: true }),
  );
  expect(records.map(({ action, outcome }) => [action, outcome])).toEqual(
    ["started", "completed", "started", "failed"].map((outcome) => [
      "getDescriptionImage",
      outcome,
    ]),
  );
  expect(JSON.stringify(records)).not.toMatch(/private-|88572|R0lGODdh/);
});

it("shows a cached IPC preview before the live reply, without asking for the same bytes twice", async () => {
  const api = new IpcApiClient(bridge);
  const cached = "data:image/gif;base64,R0lGODdh";
  const tag = 'W/"ea443026-3db7-42e5-bb88-6c8ef5ef6b02"';
  const shown = vi.fn();
  let release!: () => void;
  mock.invoke
    .mockResolvedValueOnce({ value: { cached, tag } })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ value: null });
        }),
    );
  const checking = api.getDescriptionImage(
    "repo",
    7,
    "key",
    new AbortController().signal,
    false,
    shown,
  );
  await vi.waitFor(() => expect(shown).toHaveBeenCalledWith(cached));
  expect(mock.invoke.mock.calls.map(([, input]) => input.cache)).toEqual([
    "cached-first",
    { tag },
  ]);
  release();
  expect(await checking).toBe(cached);
});

it("validates inline comments, cancels by request ID and logs no comment data", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const url = "https://github.com/private-org/private-repo";
  const number = 874532;
  const controller = new AbortController();
  const read = () =>
    api.getInlineComments(
      url,
      number,
      inlineCommentRevision,
      controller.signal,
    );
  let release!: () => void;
  mock.invoke
    .mockResolvedValueOnce({ value: [inlineComment] })
    .mockResolvedValueOnce({ value: [{ ...inlineComment, line: 0 }] })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ value: [inlineComment] });
        }),
    );
  await expect(read()).resolves.toEqual([inlineComment]);
  await expect(read()).rejects.toThrow("couldn't read the file comments");
  const pending = read();
  const id = mock.invoke.mock.lastCall?.[1].id;
  expect(mock.invoke).toHaveBeenLastCalledWith(channels.getInlineComments, {
    url,
    number,
    revision: inlineCommentRevision,
    id: expect.any(String),
  });
  controller.abort();
  release();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(mock.send.mock.calls).toEqual([[channels.cancel, id]]);
  expect(
    records
      .filter(
        (r) => r.action === "getInlineComments" && r.outcome !== "started",
      )
      .map((r) => r.outcome),
  ).toEqual(["completed", "failed", "cancelled"]);
  const logs = JSON.stringify(records);
  expect(logs).not.toMatch(/private-|874532|987632|a{40}|b{40}/);
  expect(logs).not.toContain(id);
});

it("reads the PR discussion over its own channel and rejects an inline-comment payload", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const url = "https://github.com/private-org/private-repo";
  const read = () =>
    api.getPullComments(url, 874532, new AbortController().signal);
  const comment = {
    id: inlineComment.id,
    author: inlineComment.author,
    createdAt: inlineComment.createdAt,
    body: inlineComment.body,
  };
  mock.invoke
    .mockResolvedValueOnce({ value: [comment] })
    .mockResolvedValueOnce({ value: [inlineComment] });
  await expect(read()).resolves.toEqual([comment]);
  expect(mock.invoke).toHaveBeenLastCalledWith(channels.getPullComments, {
    url,
    number: 874532,
    id: expect.any(String),
  });
  await expect(read()).rejects.toThrow("couldn't read the discussion");
  expect(records.at(-1)).toMatchObject({
    action: "getPullComments",
    outcome: "failed",
  });
  expect(JSON.stringify(records)).not.toMatch(/private-|874532|987632/);
});

it("reads commit paths through the cancellable display bridge and rejects malformed paths", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const url = "https://github.com/private-org/private-repo",
    commit = "e".repeat(40);
  const result = { paths: ["private-path.ts"], mayBeIncomplete: false };
  mock.invoke.mockResolvedValueOnce({ value: result }).mockResolvedValueOnce({
    value: { ...result, paths: [{ patch: "+private-content" }] },
  });
  const read = () =>
    api.getCommitFiles(url, 874532, commit, new AbortController().signal);
  await expect(read()).resolves.toEqual(result);
  expect(mock.invoke).toHaveBeenLastCalledWith(channels.getCommitFiles, {
    url,
    commit,
    number: 874532,
    id: expect.any(String),
  });
  await expect(read()).rejects.toThrow("Invalid commit file list");
  expect(records.at(-1)).toMatchObject({
    action: "getCommitFiles",
    outcome: "failed",
  });
  expect(JSON.stringify(records)).not.toMatch(/private-|874532|e{40}/);
});

it("forwards the overview-only scope and cancels that request by ID", async () => {
  const records = captureActivity(webActivity);
  const api = loggedWebClient(new IpcApiClient(bridge));
  const controller = new AbortController();
  let finish!: () => void;
  mock.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ value: {} });
      }),
  );
  const done = api.summarisePull(
    "private-repo",
    7,
    controller.signal,
    undefined,
    undefined,
    undefined,
    { overviewOnly: true },
  );
  const input = mock.invoke.mock.calls[0][1];
  expect(input).toMatchObject({ number: 7, overviewOnly: true });
  controller.abort();
  finish();
  await expect(done).rejects.toMatchObject({ name: "AbortError" });
  expect(mock.send.mock.calls).toEqual([[channels.cancel, input.id]]);
  expect(records.map(({ action, outcome }) => [action, outcome])).toEqual([
    ["reviewOverview", "started"],
    ["reviewOverview", "cancelled"],
  ]);
  expect(JSON.stringify(records)).not.toContain("private-");
});

it.each([7, "feature/chat#7"])(
  "routes chat deltas for %s to their own request and removes the listener after an error",
  async (subject) => {
    const onText = vi.fn();
    mock.invoke.mockImplementationOnce(async (_, { streamId }) => {
      events.emit(channels.chatText, "another request", "wrong reply");
      events.emit(channels.chatText, streamId, "A partial reply");
      events.emit(channels.chatText, "another request", null);
      events.emit(channels.chatText, streamId, null);
      return { error: "Connection lost" };
    });
    const result = new IpcApiClient(bridge).reviewChat(
      "repo",
      subject,
      {
        action: "ask",
        id: crypto.randomUUID(),
        question: "Why?",
        expectedTurns: 0,
      },
      onText,
    );
    expect(mock.invoke.mock.calls[0][1]).toMatchObject(
      typeof subject === "string" ? { branch: subject } : { number: subject },
    );
    expect(onText.mock.calls.flat()).toEqual(["A partial reply", null]);
    await expect(result).rejects.toThrow("Connection lost");
    expect(events.listenerCount(channels.chatText)).toBe(0);
  },
);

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
      stream: false,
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
  events.emit(channels.text, "different", "ignored");
  events.emit(channels.text, id, "hello");
  const abort = registerCancel.mock.calls[0]?.[0];
  abort?.();
  abort?.();
  events.emit(channels.text, id, "late");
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
  };
  events.emit(channels.progress, "other", event);
  events.emit(channels.progress, input.id, event);
  controller.abort();
  events.emit(channels.progress, input.id, event);
  finish({ value: {} });
  await expect(done).rejects.toMatchObject({ name: "AbortError" });
  expect(onProgress.mock.calls).toEqual([[event]]);
  expect(events.listenerCount(channels.progress)).toBe(0);
});
