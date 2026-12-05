import { expect, it, vi } from "vitest";
import { captureActivity } from "../../../../core/test/fixtures/capture-activity";
import { serverActivity } from "../../../src/observability/activity";
import { github } from "../../fixtures/repository";
import { fixture } from "./fixture";

it("accepts a question in the fresh chat while the archived transcript is still being named", async () => {
  const { app, browser, answer, titleConversation } = fixture();
  const { client, cookie } = browser(true);
  const report = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  const id = report.chatId;
  expect.assert(id);
  const list = () => client.reviewChat(github, 7, { action: "list" });
  const read = (id: string) =>
    client.reviewChat(github, 7, { action: "read", id });
  await read(id);
  expect(await list()).toMatchObject({ lastId: id, threads: [] });
  const ask = {
    action: "ask",
    id,
    expectedTurns: 0,
    question: "First question",
  } as const;
  await client.reviewChat(github, 7, ask);
  const { thread } = await client.reviewChat(github, 7, {
    ...ask,
    question: "Later question about an unrelated topic",
    expectedTurns: 1,
  });
  expect.assert(thread);
  const restart = {
    action: "restart",
    id,
    expectedUpdatedAt: thread.updatedAt,
  } as const;
  await expect(
    client.reviewChat(github, 7, { ...restart, expectedUpdatedAt: -1 }),
  ).rejects.toThrow("timestamp");
  await expect(
    browser(true).client.reviewChat(github, 7, restart),
  ).rejects.toThrow("no longer available");
  let releaseTitle!: (title: string) => void;
  titleConversation.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        releaseTitle = resolve;
      }),
  );
  const connection = new AbortController();
  const response = await app.request(
    `/api/repositories/chat?${new URLSearchParams({ url: github, pull: "7" })}`,
    {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(restart),
      signal: connection.signal,
    },
  );
  expect(response.status).toBe(200);
  const fresh = await response.json();
  connection.abort();
  expect(fresh.thread).toMatchObject({
    id,
    reviewSummary: report.summary,
    turns: [],
  });
  expect(fresh.thread).not.toHaveProperty("title");
  expect(answer).toHaveBeenCalledTimes(2);
  await expect(client.reviewChat(github, 7, restart)).rejects.toThrow(
    "changed",
  );

  const archive = (await list()).threads?.find((item) => item.archived);
  expect.assert(archive && archive.id !== id);
  expect(archive.title).toBe(ask.question);
  expect((await read(archive.id)).thread).toMatchObject({
    archived: true,
    title: archive.title,
    turns: thread.turns,
  });
  expect((await list()).lastId).toBe(id);
  await expect(
    client.reviewChat(github, 7, { ...ask, id: archive.id, expectedTurns: 1 }),
  ).rejects.toThrow("read-only");
  await expect(
    client.reviewChat(github, 7, { ...restart, id: archive.id }),
  ).rejects.toThrow("read-only");
  await client.reviewChat(github, 7, {
    ...ask,
    question: "Unrelated follow-up",
  });
  expect(answer.mock.calls[2][1].recentTurns).toEqual([]);
  expect(answer.mock.calls[2][1].evidence).toEqual(
    answer.mock.calls[0][1].evidence,
  );
  releaseTitle("Label wording changes");
  await vi.waitFor(async () =>
    expect(
      (await list()).threads?.find((item) => item.id === archive.id)?.title,
    ).toBe("Label wording changes"),
  );
  expect((await read(id)).thread).toMatchObject({
    turns: [{ question: "Unrelated follow-up" }],
  });
  await expect(
    client.reviewChat(github, 7, {
      ...ask,
      expectedTurns: 1,
      expectedUpdatedAt: thread.updatedAt,
    }),
  ).rejects.toThrow("changed");
  expect((await read(archive.id)).thread?.turns).toEqual(thread.turns);
  expect(titleConversation).toHaveBeenCalledOnce();
  expect(titleConversation.mock.calls[0][1]).toEqual(thread.turns[0]);
});

it("keeps a short readable archive title if the background model fails", async () => {
  const records = captureActivity(serverActivity);
  const { browser, titleConversation } = fixture();
  const { client } = browser(true);
  const { chatId: id } = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  expect.assert(id);
  const question = `What changes here?\n${"private-detail ".repeat(10)}`;
  const ask = { action: "ask", id, question, expectedTurns: 0 } as const;
  const { thread } = await client.reviewChat(github, 7, ask);
  expect.assert(thread);
  const restart = {
    action: "restart",
    id,
    expectedUpdatedAt: thread.updatedAt,
  } as const;
  titleConversation.mockRejectedValueOnce(new Error("private-model-error"));
  expect(await client.reviewChat(github, 7, restart)).toMatchObject({
    thread: { id, turns: [] },
  });
  const { threads } = await client.reviewChat(github, 7, { action: "list" });
  const archives = threads?.filter((item) => item.archived);
  expect(archives).toHaveLength(1);
  expect(archives?.[0].title).toMatch(
    /^What changes here\? private-detail[^\n]{0,31}…$/u,
  );
  expect(
    records
      .filter((r) => r.action === "updateArchiveTitle")
      .map((r) => r.outcome),
  ).toEqual(["started", "failed"]);
  expect(JSON.stringify(records)).not.toMatch(/private-|What changes here/);
});

it("does not archive a conversation while a reply is being generated", async () => {
  const { browser, answer } = fixture();
  const { client } = browser(true);
  const { chatId: id } = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  expect.assert(id);
  const ask = {
    action: "ask",
    id,
    question: "Why?",
    expectedTurns: 0,
  } as const;
  const { thread } = await client.reviewChat(github, 7, ask);
  expect.assert(thread);
  let release!: (value: string) => void;
  answer.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const pending = client.reviewChat(github, 7, { ...ask, expectedTurns: 1 });
  try {
    await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
    await expect(
      client.reviewChat(github, 7, {
        action: "restart",
        id,
        expectedUpdatedAt: thread.updatedAt,
      }),
    ).rejects.toThrow("awaiting a reply");
  } finally {
    release("Second answer.");
    await pending;
  }
  const { threads } = await client.reviewChat(github, 7, { action: "list" });
  expect(threads?.map((item) => item.id)).toEqual([id]);
});
