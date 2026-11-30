import type {
  AnalysisEngine,
  LineChatSelection,
} from "@workspace/core/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { HttpApiClient } from "../../web/src/api/http";
import { createApp } from "./app";
import { github } from "./repository-test-fixture";
import { Sessions } from "./sessions";

function fixture(
  file: {
    filename: string;
    status: string;
    patch: string;
    previous_filename?: string;
  } = { filename: "label.ts", status: "modified", patch: "+label" },
) {
  const credentials = { mode: "github", token: "model-token" } as const;
  const grant = { url: github, auth: "token", token: "stored-grant" } as const;
  const sessions = new Sessions();
  onTestFinished(() => sessions.close());
  const report = {
    summary: "Updates a label.\n\nOnly the wording changes.",
    level: "ok" as const,
    scores: fixtureScores(0),
  };
  const answer = vi.fn<AnalysisEngine["answerReview"]>(
    async () => "Only its wording.",
  );
  const app = createApp(
    {
      answerReview: answer,
      testConnection: vi.fn(),
      listReviewModels: vi.fn(),
      summariseFile: vi.fn(async () => ({ ...report, findings: [] })),
      summarisePull: vi.fn(async () => report),
    },
    { byokUrls: [] },
    sessions,
  );
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url, init) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        "Bearer stored-grant",
      );
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          title: "Label",
          head: { sha: "a".repeat(40) },
          base: { sha: "b".repeat(40) },
        });
      if (path.endsWith("/files")) return Response.json([file]);
      return Response.json([]);
    });
  onTestFinished(() => provider.mockRestore());
  function browser(connected: boolean, workspaceCookie?: string) {
    const cookie = [
      `session=${sessions.create(credentials, undefined, connected ? [grant] : [])}`,
      workspaceCookie,
    ]
      .filter(Boolean)
      .join("; ");
    const client = new HttpApiClient(async (path, init) => {
      const headers = new Headers(init?.headers);
      headers.set("Cookie", cookie);
      return app.request(String(path), { ...init, headers });
    });
    return { client, cookie };
  }
  return { app, answer, browser, provider, credentials };
}

it("explains an authorized mixed selection without a file review and reopens its saved conversation", async () => {
  const { browser, answer, provider } = fixture({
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
  expect(
    (await client.reviewChat(github, 7, { action: "list" })).threads?.[0]?.id,
  ).toBe(id);
  const before = await prepare({ side: "before", start: 8, end: 8 });
  expect(before.thread?.label).toBe("old-label.ts · Before 8");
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

it("delivers chat text before completion and saves only a finished turn", async () => {
  const { app, browser, answer } = fixture();
  const workspace = await app.request("/api/preferences");
  const { client } = browser(
    true,
    workspace.headers.get("set-cookie")?.split(";")[0],
  );
  const { chatId: id } = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  expect.assert(id);
  const guidance = "Explain effects on existing users.";
  await client.updatePreferences({ changes: { reviewGuidance: guidance } });
  const read = () => client.reviewChat(github, 7, { action: "read", id });
  const ask = {
    action: "ask",
    id,
    question: "Why?",
    expectedTurns: 0,
  } as const;
  const onText = vi.fn();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  answer.mockImplementationOnce(
    async (_credentials, _input, _signal, _model, emit) => {
      emit?.("Only its ");
      await gate;
      emit?.("wording.");
      return "Only its wording.";
    },
  );
  const pending = client.reviewChat(github, 7, ask, onText);
  try {
    await vi.waitFor(() => expect(onText).toHaveBeenCalledWith("Only its "));
    expect(answer.mock.lastCall?.at(-1)).toBe(guidance);
    expect((await read()).thread?.turns).toEqual([]);
  } finally {
    release();
  }
  const saved = await pending;
  expect(onText.mock.calls.flat()).toEqual(["Only its ", "wording."]);
  expect(saved.thread?.turns).toEqual([
    { question: "Why?", answer: "Only its wording." },
  ]);
  answer
    .mockImplementationOnce(
      async (_credentials, _input, _signal, _model, emit) => {
        emit?.("Unfinished");
        throw new Error("private provider error");
      },
    )
    .mockImplementationOnce(
      async (_credentials, _input, _signal, _model, emit) => {
        emit?.("Recovered.");
        return "Recovered.";
      },
    );
  onText.mockClear();
  const recovered = await client.reviewChat(
    github,
    7,
    { ...ask, expectedTurns: 1 },
    onText,
  );
  expect(onText.mock.calls.flat()).toEqual(["Unfinished", null, "Recovered."]);
  expect(recovered.thread?.turns).toEqual([
    { question: ask.question, answer: "Only its wording." },
    { question: ask.question, answer: "Recovered." },
  ]);
  answer
    .mockClear()
    .mockRejectedValue(
      new DOMException("private upstream error", "TimeoutError"),
    );
  onText.mockClear();
  await expect(
    client.reviewChat(github, 7, { ...ask, expectedTurns: 2 }, onText),
  ).rejects.toThrow("timed out after four attempts");
  expect(answer).toHaveBeenCalledTimes(4);
  expect(onText.mock.calls.flat()).toEqual([null, null, null]);
  expect((await read()).thread?.turns).toEqual(recovered.thread?.turns);
});

it("scopes chat history to its login, shares model admission, and discards late answers after repository revocation", async () => {
  const { app, browser, answer, credentials } = fixture();
  const { client, cookie } = browser(true);
  const report = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  const id = report.chatId;
  expect.assert(id);
  expect((await client.getPullDetails(github, 7)).cached?.pull?.chatId).toBe(
    id,
  );
  const ask = {
    action: "ask",
    id,
    question: "What changed?",
    expectedTurns: 0,
  } as const;
  expect(await client.reviewChat(github, 7, ask)).toMatchObject({
    thread: {
      id,
      turns: [{ question: ask.question, answer: "Only its wording." }],
    },
  });

  expect(answer.mock.calls[0][0]).toEqual(credentials);
  const other = browser(true).client;
  expect(await other.reviewChat(github, 7, { action: "list" })).toEqual({
    threads: [],
  });
  await expect(
    other.reviewChat(github, 7, { action: "read", id }),
  ).rejects.toThrow();
  let release!: (value: string) => void;
  answer.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const pending = client.reviewChat(github, 7, { ...ask, expectedTurns: 1 });
  try {
    await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
    expect(
      (
        await app.request("/api/connection", {
          method: "POST",
          headers: { Cookie: cookie },
        })
      ).status,
    ).toBe(409);
    await client.removeRepository(github);
    expect(answer.mock.calls[1][2].aborted).toBe(true);
  } finally {
    release("Stale answer");
    await expect(pending).rejects.toThrow();
  }
  await client.connectRepository({
    url: github,
    auth: "token",
    token: "stored-grant",
  });
  expect(await client.reviewChat(github, 7, { action: "list" })).toEqual({
    threads: [],
  });
  await expect(
    client.reviewChat(github, 7, { action: "read", id }),
  ).rejects.toThrow();
});
