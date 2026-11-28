import type { AnalysisEngine } from "@workspace/core/contracts";
import { expect, it, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { HttpApiClient } from "../../web/src/api/http";
import { createApp } from "./app";
import { github } from "./repository-test-fixture";
import { Sessions } from "./sessions";

function fixture() {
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
      if (path.endsWith("/files"))
        return Response.json([
          { filename: "label.ts", status: "modified", patch: "+label" },
        ]);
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
  answer.mockImplementationOnce(
    async (_credentials, _input, _signal, _model, emit) => {
      emit?.("Unfinished");
      throw new Error("private provider error");
    },
  );
  await expect(
    client.reviewChat(github, 7, { ...ask, expectedTurns: 1 }, onText),
  ).rejects.toThrow("Could not load review chat");
  expect(onText).toHaveBeenLastCalledWith("Unfinished");
  expect((await read()).thread?.turns).toEqual(saved.thread?.turns);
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
