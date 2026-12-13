import { RepositoryRateLimitError } from "@workspace/core/repositories";
import { expect, it, vi } from "vitest";
import { github } from "../../fixtures/repository";
import { fixture } from "./fixture";

it("preserves throttling when the live access check fails before a streamed chat answer", async () => {
  const { browser, provider, answer } = fixture();
  const { client } = browser(true);
  const { chatId: id } = await client.summarisePull(
    github,
    7,
    new AbortController().signal,
  );
  expect.assert(id);
  provider.mockResolvedValue(
    new Response("private-body", {
      status: 429,
      headers: { "retry-after": "30" },
    }),
  );
  const onText = vi.fn();
  const pending = client.reviewChat(
    github,
    7,
    { action: "ask", id, question: "Why?", expectedTurns: 0 },
    onText,
  );
  await expect(pending).rejects.toBeInstanceOf(RepositoryRateLimitError);
  await expect(pending).rejects.toThrow("HTTP 429");
  expect(answer).not.toHaveBeenCalled();
  expect(onText).not.toHaveBeenCalled();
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
  const guidance = {
    general: "Explain effects on existing users.",
    repository: "Explain effects for this private team.",
  };
  await client.updatePreferences({
    changes: {
      repository: { action: "add", url: github },
      reviewGuidance: guidance.general,
      repositoryPreference: {
        url: github,
        reviewGuidance: guidance.repository,
      },
    },
  });
  const other = `${github}-other`;
  // The visible repository is not necessarily the one this conversation belongs to.
  await client.updatePreferences({
    changes: {
      repository: { action: "add", url: other },
      repositoryPreference: {
        url: other,
        reviewGuidance: "Other team's private guidance.",
      },
    },
  });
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
    expect(answer.mock.lastCall?.at(-1)).toEqual(guidance);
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
