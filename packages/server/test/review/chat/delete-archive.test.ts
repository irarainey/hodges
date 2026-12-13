import { setImmediate } from "node:timers/promises";
import { expect, it } from "vitest";
import { github } from "../../fixtures/repository";
import { fixture } from "./fixture";

it("deletes only the selected archive, even if its title arrives after deletion", async () => {
  const { browser, titleConversation, provider } = fixture();
  const { client } = browser(true);
  const { chatId } = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  expect.assert(chatId);
  const id = chatId;
  const list = () => client.reviewChat(github, 7, { action: "list" });
  async function archive(question: string) {
    const { thread } = await client.reviewChat(github, 7, {
      action: "ask",
      id,
      question,
      expectedTurns: 0,
    });
    expect.assert(thread);
    await client.reviewChat(github, 7, {
      action: "restart",
      id: thread.id,
      expectedUpdatedAt: thread.updatedAt,
    });
  }
  await archive("Keep this conversation");
  const kept = (await list()).threads?.find((item) => item.archived);
  expect.assert(kept);
  let releaseTitle!: (title: string) => void;
  titleConversation.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        releaseTitle = resolve;
      }),
  );
  await archive("Remove this conversation");
  const removed = (await list()).threads?.find(
    (item) => item.archived && item.id !== kept.id,
  );
  expect.assert(removed);
  const remove = {
    action: "deleteHistory",
    id: removed.id,
    expectedUpdatedAt: removed.updatedAt,
  } as const;
  provider.mockClear();
  try {
    await expect(
      browser(false).client.reviewChat(github, 7, remove),
    ).rejects.toThrow("Reconnect this repository");
    await expect(
      browser(true).client.reviewChat(github, 7, remove),
    ).rejects.toThrow("no longer in history");
    await expect(
      client.reviewChat(github, 7, { action: "deleteArchive", id }),
    ).rejects.toThrow("Only archived");
    await expect(client.reviewChat(github, 7, remove)).resolves.toEqual({
      deletedId: removed.id,
    });
    expect(provider).not.toHaveBeenCalled();
  } finally {
    releaseTitle("Too late to rename");
    await setImmediate();
  }
  await expect(
    client.reviewChat(github, 7, { action: "read", id: removed.id }),
  ).rejects.toThrow("no longer available");
  const result = await list();
  expect(result.lastId).toBe(id);
  expect(result.threads?.map((item) => item.id).sort()).toEqual(
    [id, kept.id].sort(),
  );
  expect(
    (await client.reviewChat(github, 7, { action: "read", id: kept.id })).thread
      ?.turns[0].question,
  ).toBe("Keep this conversation");
});

it("rejects a stale history deletion and does not restore deleted messages when a title finishes", async () => {
  const { browser, titleConversation } = fixture();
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
  const first = (await client.reviewChat(github, 7, ask)).thread;
  expect.assert(first);
  const second = (
    await client.reviewChat(github, 7, { ...ask, expectedTurns: 1 })
  ).thread;
  expect.assert(second);
  const remove = {
    action: "deleteHistory",
    id,
    expectedUpdatedAt: second.updatedAt,
  } as const;
  await expect(
    client.reviewChat(github, 7, {
      ...remove,
      expectedUpdatedAt: first.updatedAt,
    }),
  ).rejects.toThrow("changed");
  let release!: (title: string) => void;
  const namingStarted = new Promise<void>((ready) => {
    titleConversation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
          ready();
        }),
    );
  });
  const pending = client.reviewChat(github, 7, {
    ...remove,
    action: "nameConversation",
  });
  await namingStarted;
  try {
    expect(await client.reviewChat(github, 7, remove)).toEqual({
      deletedId: id,
    });
  } finally {
    release("Old title");
  }
  expect(await pending).toEqual({});
  expect(await client.reviewChat(github, 7, { action: "list" })).toEqual({
    threads: [],
  });
  const fresh = (await client.reviewChat(github, 7, { action: "read", id }))
    .thread;
  expect(fresh?.turns).toEqual([]);
  expect(fresh?.title).toBeUndefined();
  expect(fresh?.updatedAt).toBeGreaterThan(second.updatedAt);
});
