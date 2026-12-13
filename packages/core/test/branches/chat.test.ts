import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { openBranchComparison, reviewBranch } from "../../src/branches/review";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { ReviewChats } from "../../src/chat/review-chats";
import type { AnalysisEngine } from "../../src/contracts/analysis-engine";
import type { ReviewChatRequest } from "../../src/contracts/chat";
import {
  base,
  branch,
  compare,
  credentials,
  data,
  engine,
  grant,
  head,
  provider,
  request,
  signal,
} from "./fixture";

afterEach(() => vi.unstubAllGlobals());

async function setup() {
  const response = data();
  const host = provider(response);
  const comparison = await compare();
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = db.scope("branch-chat");
  const chats = new ReviewChats(store);
  const options = { ...request(comparison.revision), store, chats };
  const model = {
    ...engine(),
    answerReview: vi
      .fn<AnalysisEngine["answerReview"]>()
      .mockResolvedValue("The editor keeps the draft."),
  };
  const reviewed = await reviewBranch(model, options);
  const send = (op: ReviewChatRequest) => chats.request(model, options, op);
  const ask = (id: string) =>
    send({
      action: "ask",
      id,
      expectedTurns: 0,
      question: "Why does the draft survive?",
    });
  const overviewId = reviewed.overview.chatId,
    fileId = reviewed.files[0].report.chatId;
  expect.assert(overviewId && fileId);
  return {
    ...host,
    response,
    comparison,
    options,
    model,
    reviewed,
    send,
    ask,
    overviewId,
    fileId,
    chats,
  };
}

it("grounds branch overview and file chats in their own evidence and restores discussions without a PR", async () => {
  const { model, options, send, ask, overviewId, fileId, chats } =
    await setup();
  await ask(overviewId);
  expect(model.answerReview.mock.calls[0][1].evidence).toMatchObject({
    branch,
    scope: "Branch review",
    reviewedHead: head,
    context: {
      comparison: { base, head, defaultBranch: "trunk" },
      reviewedChange: { branchComparison: true },
    },
  });

  await ask(fileId);
  const evidence = model.answerReview.mock.calls[1][1].evidence;
  expect(evidence).toMatchObject({
    branch,
    scope: "File: draft.ts",
    context: { change: { patch: "@@ -1 +1 @@\n-old\n+new" } },
  });
  expect(evidence).not.toHaveProperty("prNumber");
  const cached = await openBranchComparison(
    grant,
    credentials,
    branch,
    signal,
    options,
  );
  expect(cached.cached).toMatchObject({
    overview: { chatId: overviewId },
    files: [{ discussed: true, report: { chatId: fileId } }],
  });
  expect(
    await send({ action: "resume", file: "draft.ts", ids: [fileId] }),
  ).toMatchObject({
    thread: { id: fileId, turns: [{ answer: "The editor keeps the draft." }] },
  });
  await expect(
    chats.request(
      model,
      { ...options, branch: "same-head" },
      { action: "read", id: fileId },
    ),
  ).rejects.toThrow("no longer available");
  const list = await send({ action: "list" });
  expect(list.threads?.map((t) => t.id).sort()).toEqual(
    [fileId, overviewId].sort(),
  );
});

it("discards answers and reviews if the configured target changes during inference, even at the same commit", async () => {
  const { options, overviewId, chats, model } = await setup();
  let target = "trunk";
  const host = { ...options, targetBranch: () => target };
  model.answerReview.mockImplementationOnce(async () => {
    target = "release";
    return "An outdated answer.";
  });
  await expect(
    chats.request(model, host, {
      action: "ask",
      id: overviewId,
      expectedTurns: 0,
      question: "Why?",
    }),
  ).rejects.toThrow("branch changed");
  await expect(
    chats.request(model, host, { action: "read", id: overviewId }),
  ).resolves.toMatchObject({
    thread: { turns: [] },
  });
  target = "trunk";
  model.summarisePull.mockImplementationOnce(async (...args) => {
    target = "release";
    return engine().summarisePull(...args);
  });
  await expect(reviewBranch(model, host)).rejects.toThrow(
    "branch comparison changed",
  );
});

it("deletes a branch archive without a provider connection and keeps its linked review conversation", async () => {
  const { ask, overviewId, send, fetch, chats, model, options } = await setup();
  const { thread } = await ask(overviewId);
  expect.assert(thread);
  await send({
    action: "restart",
    id: overviewId,
    expectedUpdatedAt: thread.updatedAt,
  });
  const archive = (await send({ action: "list" })).threads?.find(
    (item) => item.archived,
  );
  expect.assert(archive);
  const connected = fetch.getMockImplementation();
  expect.assert(connected);
  fetch.mockClear().mockRejectedValue(new TypeError("fetch failed"));
  const remove = { action: "deleteArchive", id: archive.id } as const;
  await expect(
    chats.request(model, { ...options, branch: "other" }, remove),
  ).rejects.toThrow("Only archived");
  await expect(
    chats.request(model, { ...options, signal: AbortSignal.abort() }, remove),
  ).rejects.toMatchObject({ name: "AbortError" });
  await expect(send(remove)).resolves.toEqual({ deletedId: archive.id });
  await expect(
    send({ action: "deleteArchive", id: overviewId }),
  ).rejects.toThrow("Only archived");
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockImplementation(connected);
  expect(
    (await send({ action: "list" })).threads?.map((item) => item.id),
  ).toEqual([overviewId]);
});

it("removes the messages of an earlier branch review without breaking its review link", async () => {
  const { ask, overviewId, fileId, send, fetch, refs, response, reviewed } =
    await setup();
  await ask(fileId);
  const { thread } = await ask(overviewId);
  expect.assert(thread);
  const pinned = fetch.getMockImplementation();
  expect.assert(pinned);
  fetch.mockImplementation((url, init) =>
    url.pathname.endsWith(`/compare/${base}...${head}`)
      ? Promise.resolve(Response.json(response))
      : pinned(url, init),
  );
  refs.head = "e".repeat(40);
  const target = { id: overviewId, expectedUpdatedAt: thread.updatedAt };
  await expect(send({ action: "restart", ...target })).rejects.toThrow(
    "read-only",
  );
  fetch.mockClear();
  expect(await send({ action: "deleteHistory", ...target })).toEqual({
    deletedId: overviewId,
  });
  expect(fetch).not.toHaveBeenCalled();
  const list = await send({ action: "list" });
  expect(list.threads?.map((item) => item.id)).toEqual([fileId]);
  expect(list.lastId).toBeUndefined();
  refs.head = head;
  const restored = await send({ action: "read", id: overviewId });
  expect(restored.thread).toMatchObject({
    turns: [],
    reviewSummary: reviewed.overview.summary,
  });
  expect(restored.thread?.title).toBeUndefined();
  expect((await ask(overviewId)).thread?.turns).toHaveLength(1);
});

it("reconstructs selected lines from the pinned diff, rejects mismatches, and never saves an answer after a push", async () => {
  const { comparison, refs, fetch, response, send, model, ask } = await setup();
  const { path, fingerprint } = comparison.files.items[0];
  expect.assert(fingerprint);
  const selection = {
    path,
    fingerprint,
    revision: comparison.revision,
    side: "after" as const,
    start: 1,
    end: 1,
  };
  await expect(
    send({
      action: "lines",
      selection: { ...selection, fingerprint: "d".repeat(64) },
    }),
  ).rejects.toThrow("diff changed");
  await expect(
    send({ action: "lines", selection: { ...selection, end: 5 } }),
  ).rejects.toThrow("single visible change block");
  const { thread } = await send({ action: "lines", selection });
  expect.assert(thread);
  await ask(thread.id);
  expect(model.answerReview.mock.calls[0][1].evidence).toMatchObject({
    branch,
    context: {
      path,
      lines: expect.arrayContaining([
        { after: 1, diff: "+new", selected: true },
      ]),
    },
  });
  const readPinned = fetch.getMockImplementation();
  expect.assert(readPinned);
  fetch.mockImplementation((url, init) =>
    url.pathname.endsWith(`/compare/${base}...${head}`)
      ? Promise.resolve(Response.json(response))
      : readPinned(url, init),
  );
  model.answerReview.mockImplementationOnce(async () => {
    refs.head = "e".repeat(40);
    return "An outdated answer.";
  });
  await expect(
    send({
      action: "ask",
      id: thread.id,
      question: "Which line?",
      expectedTurns: 1,
    }),
  ).rejects.toThrow("branch changed");
  const old = await send({ action: "read", id: thread.id });
  expect(old.thread?.turns).toHaveLength(1);
  await expect(
    send({
      action: "ask",
      id: thread.id,
      question: "What about now?",
      expectedTurns: 1,
    }),
  ).rejects.toThrow("read-only");
  expect(model.answerReview).toHaveBeenCalledTimes(2);
  response.files[0].patch = undefined;
  expect(await send({ action: "list" })).toEqual({ threads: [] });
  await expect(send({ action: "read", id: thread.id })).rejects.toThrow(
    "evidence is no longer available",
  );
});
