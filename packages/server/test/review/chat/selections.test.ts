import type { LineChatSelection } from "@workspace/core/contracts";
import { expect, it, vi } from "vitest";
import { github } from "../../fixtures/repository";
import { fixture } from "./fixture";

it("explains an authorized mixed selection without a file review and reopens its saved conversation", async () => {
  const { browser, answer, provider, titleConversation } = fixture({
    filename: "label.ts",
    previous_filename: "old-label.ts",
    status: "renamed",
    patch:
      "@@ -8,2 +12,3 @@\n-old label\n+new label\n+hint\n context\n@@ -21 +25 @@\n-later\n+unrelated",
  });
  const { client } = browser(true);
  const file = await client.getFileChange(
    github,
    7,
    "label.ts",
    new AbortController().signal,
  );
  expect.assert(file.kind === "patch" && file.revision);
  const selection: LineChatSelection = {
    path: file.path,
    revision: file.revision,
    fingerprint: file.fingerprint,
    side: "unified",
    start: 1,
    end: 3,
  };
  const prepare = (overrides?: Partial<LineChatSelection>) =>
    client.reviewChat(github, 7, {
      action: "lines",
      model: "primary",
      selection: { ...selection, ...overrides },
    });
  const id = (await prepare()).thread?.id;
  expect.assert(id);
  expect(answer).not.toHaveBeenCalled();
  const ask = {
    action: "ask",
    id,
    question: "Explain these lines",
    expectedTurns: 0,
  } as const;
  const result = await client.reviewChat(github, 7, ask, vi.fn());
  expect(result.thread).toMatchObject({
    label: "label.ts · Before 8 / After 12–13",
    lineRevision: file.revision,
    turns: [{ question: ask.question, answer: "Only its wording." }],
  });
  expect(answer.mock.calls[0][3]).toBe("primary");
  expect(answer.mock.calls[0][1].evidence).toMatchObject({
    context: {
      lines: [
        { before: 8, diff: "-old label", selected: true },
        { after: 12, diff: "+new label", selected: true },
        { after: 13, diff: "+hint", selected: true },
        { diff: " context", selected: false },
      ],
    },
  });
  expect((await prepare()).thread).toEqual(result.thread);
  expect.assert(result.thread);
  await client.reviewChat(github, 7, {
    action: "nameConversation",
    id,
    expectedUpdatedAt: result.thread.updatedAt,
  });
  expect(titleConversation.mock.calls[0]?.[3]).toBe("primary");
  expect(
    (await client.reviewChat(github, 7, { action: "list" })).threads,
  ).toMatchObject([
    {
      id,
      filePath: "label.ts",
      lineRevision: file.revision,
      title: "Label wording changes",
    },
  ]);
  const before = await prepare({ side: "before", start: 8, end: 8 });
  expect(before.thread).toMatchObject({
    label: "old-label.ts · Before 8",
    filePath: "label.ts",
  });
  expect((await prepare({ end: 1 })).thread?.label).toBe(before.thread?.label);
  for (const invalid of [
    { end: 7 },
    { fingerprint: "f".repeat(64) },
    { revision: "stale" },
    { path: "other.ts" },
    { path: "data.csv" },
  ])
    await expect(prepare(invalid)).rejects.toThrow();
  await expect(
    browser(false).client.reviewChat(github, 7, { action: "lines", selection }),
  ).rejects.toThrow();
  provider.mockImplementationOnce(async () =>
    Response.json({
      number: 7,
      head: { sha: "c".repeat(40) },
      base: { sha: "b".repeat(40) },
    }),
  );
  await expect(
    client.reviewChat(github, 7, { ...ask, expectedTurns: 1 }),
  ).rejects.toThrow("PR changed");
  expect(answer).toHaveBeenCalledTimes(1);
});

it("rejects unauthorized and malformed chat requests before reading the provider or invoking a model", async () => {
  const { app, browser, provider, answer } = fixture();
  const { cookie } = browser(true);
  const path = `/api/repositories/chat?${new URLSearchParams({ url: github, pull: "7" })}`;
  const post = (Cookie: string, body: string, headers = {}) =>
    app.request(path, {
      method: "POST",
      headers: { Cookie, "Content-Type": "application/json", ...headers },
      body,
    });
  const forged = JSON.stringify({
    action: "list",
    grant: { url: github, auth: "token", token: "renderer-token" },
  });
  expect((await post("", forged)).status).toBe(401);
  expect((await post(browser(false).cookie, forged)).status).toBe(403);
  expect(
    (await post(cookie, forged, { Origin: "https://different.invalid" }))
      .status,
  ).toBe(403);
  expect((await post(cookie, "{")).status).toBe(400);
  expect(
    (
      await post(
        cookie,
        JSON.stringify({ action: "ask", question: "Missing ID" }),
      )
    ).status,
  ).toBe(400);
  expect((await post(cookie, "x".repeat(32 * 1024 + 1))).status).toBe(413);
  expect(provider).not.toHaveBeenCalled();
  expect(answer).not.toHaveBeenCalled();
});
