import { setImmediate } from "node:timers/promises";
import { expect, it } from "vitest";
import { github } from "../../fixtures/repository";
import { fixture } from "./fixture";

it("deletes only the selected archive, even if its title arrives after deletion", async () => {
  const { browser, titleConversation } = fixture();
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
  const remove = { action: "deleteArchive", id: removed.id } as const;
  try {
    await expect(
      browser(true).client.reviewChat(github, 7, remove),
    ).rejects.toThrow("no longer available");
    await expect(
      client.reviewChat(github, 7, { ...remove, id }),
    ).rejects.toThrow("Only archived");
    await expect(client.reviewChat(github, 7, remove)).resolves.toEqual({
      deletedId: removed.id,
    });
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
