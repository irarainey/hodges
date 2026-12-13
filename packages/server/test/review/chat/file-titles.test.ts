import { expect, it, vi } from "vitest";
import { captureActivity } from "../../../../core/test/fixtures/capture-activity";
import { serverActivity } from "../../../src/observability/activity";
import { github } from "../../fixtures/repository";
import { fixture } from "./fixture";

function deferredText() {
  let resolve!: (value: string) => void;
  const promise = new Promise<string>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function fileDiscussion() {
  const { browser, titleConversation, answer } = fixture();
  const { client } = browser(true);
  const signal = new AbortController().signal;
  const file = await client.getFileChange(github, 7, "label.ts", signal);
  expect.assert(file.kind === "patch");
  const { chatId: id } = await client.summarisePull(github, 7, signal, {
    path: file.path,
    fingerprint: file.fingerprint,
  });
  expect.assert(id);
  const ask = {
    action: "ask",
    id,
    expectedTurns: 0,
    question: "Why change the private-label?",
  } as const;
  const { thread } = await client.reviewChat(github, 7, ask);
  expect.assert(thread);
  const name = () =>
    client.reviewChat(github, 7, {
      action: "nameConversation",
      id,
      expectedUpdatedAt: thread.updatedAt,
    });
  const list = () => client.reviewChat(github, 7, { action: "list" });
  return { client, id, thread, name, list, titleConversation, ask, answer };
}

it("names an active file discussion once without blocking reads or losing a concurrent reply", async () => {
  const records = captureActivity(serverActivity);
  const { client, id, thread, name, list, titleConversation, ask, answer } =
    await fileDiscussion();
  expect(titleConversation).not.toHaveBeenCalled();
  const naming = deferredText();
  titleConversation.mockReturnValueOnce(naming.promise);
  const pending = name();
  await vi.waitFor(() => expect(titleConversation).toHaveBeenCalledOnce());
  expect((await list()).threads).toMatchObject([
    { id, label: "File: label.ts" },
  ]);
  expect(await name()).toEqual({});
  const replying = deferredText();
  answer.mockReturnValueOnce(replying.promise);
  const followup = client.reviewChat(github, 7, {
    ...ask,
    expectedTurns: 1,
    expectedUpdatedAt: thread.updatedAt,
  });
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
  naming.resolve("Label wording changes");
  expect(await pending).toEqual({ namedId: id });
  expect((await list()).threads).toMatchObject([
    { id, title: "Label wording changes", updatedAt: thread.updatedAt },
  ]);
  replying.resolve("A second reply.");
  const { thread: updated } = await followup;
  expect.assert(updated);
  expect(updated.title).toBe("Label wording changes");
  expect(updated.turns).toHaveLength(2);
  const fresh = await client.reviewChat(github, 7, {
    action: "restart",
    id,
    expectedUpdatedAt: updated.updatedAt,
  });
  expect(fresh.thread?.title).toBeUndefined();
  expect((await list()).threads?.find((item) => item.archived)?.title).toBe(
    updated.title,
  );
  expect(titleConversation).toHaveBeenCalledOnce();
  expect(titleConversation.mock.calls[0][1]).toEqual(thread.turns[0]);
  expect(
    records
      .filter((r) => r.action === "nameConversation")
      .map((r) => r.outcome),
  ).toEqual(["started", "completed"]);
  expect(JSON.stringify(records)).not.toMatch(
    /private-label|Label wording|label\.ts|stored-grant/,
  );
});

it("discards a late file title after restart, even if the stable review ID now has another question", async () => {
  const { client, id, thread, name, titleConversation, ask } =
    await fileDiscussion();
  const naming = deferredText();
  titleConversation.mockReturnValueOnce(naming.promise);
  const pending = name();
  await vi.waitFor(() => expect(titleConversation).toHaveBeenCalledOnce());
  await client.reviewChat(github, 7, {
    action: "restart",
    id,
    expectedUpdatedAt: thread.updatedAt,
  });
  await client.reviewChat(github, 7, {
    ...ask,
    question: "A different topic?",
  });
  naming.resolve("Old topic");
  expect(await pending).toEqual({});
  const current = await client.reviewChat(github, 7, { action: "read", id });
  expect(current.thread?.title).toBeUndefined();
  expect(current.thread?.turns).toMatchObject([
    { question: "A different topic?" },
  ]);
});

it("persists a short overview title in history without archiving the conversation", async () => {
  const { browser } = fixture();
  const { client } = browser(true);
  const { chatId: id } = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  expect.assert(id);
  const { thread } = await client.reviewChat(github, 7, {
    action: "ask",
    id,
    expectedTurns: 0,
    question: "What's changing?",
  });
  expect.assert(thread);
  expect(
    await client.reviewChat(github, 7, {
      action: "nameConversation",
      id,
      expectedUpdatedAt: thread.updatedAt,
    }),
  ).toEqual({ namedId: id });
  const { threads } = await client.reviewChat(github, 7, { action: "list" });
  expect(threads).toMatchObject([{ id, title: "Label wording changes" }]);
  expect(threads?.[0].archived).toBeUndefined();
});
