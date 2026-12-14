import { RepositoryRateLimitError } from "@workspace/core/repositories";
import { describe, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { HttpApiClient } from "../../src/api/http";

const encode = (text: string) => new TextEncoder().encode(text);

describe("HTTP auth status", () => {
  it("works with a browser fetch that rejects foreign receivers", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async function (this: unknown) {
        if (this !== undefined && this !== globalThis)
          throw new TypeError("Illegal invocation");
        return Response.json({ mode: "signed-out" });
      });
    try {
      await expect(new HttpApiClient().status()).resolves.toEqual({
        mode: "signed-out",
      });
    } finally {
      fetch.mockRestore();
    }
  });
});

it("resumes a hosted summary after the previous model releases its slot", async () => {
  vi.useFakeTimers();
  try {
    const report = {
      level: "ok",
      scores: fixtureScores(0),
      summary: "Text changed.\n\nNo logic changed.",
    };
    const transport = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "Model busy" }, { status: 409 }),
      )
      .mockResolvedValueOnce(Response.json(report));
    const result = new HttpApiClient(transport).summarisePull(
      "https://github.com/example/repo",
      1,
      new AbortController().signal,
    );
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual(report);
    expect(transport).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ['event: progress\ndata: {"kind":"synthesis"}\n\n', "before completion"],
  ["event: done\ndata: null\n\n", "Invalid review event"],
  ['event: error\ndata: "Review failed"\n\n', "Review failed"],
])(
  "never treats a partial or failed review stream as a completed assessment",
  async (body, message) => {
    const client = new HttpApiClient(
      async () =>
        new Response(body, {
          headers: { "Content-Type": "text/event-stream" },
        }),
    );

    await expect(
      client.summarisePull(
        "repo",
        1,
        new AbortController().signal,
        undefined,
        undefined,
        undefined,
        {},
        vi.fn(),
      ),
    ).rejects.toThrow(message);
  },
);

it.each([
  ["", "before completion"],
  ['event: done\ndata: {"revision":"wrong"}\n\n', "Invalid branch review"],
  [
    'event: progress\ndata: {"kind":"synthesis","revision":"wrong"}\n\n',
    "Invalid branch review progress",
  ],
])(
  "never commits branch progress without a valid matching terminal review",
  async (tail, message) => {
    const revision = "a".repeat(64),
      progress = { kind: "synthesis", revision };
    const client = new HttpApiClient(
      async () =>
        new Response(
          `event: progress\ndata: ${JSON.stringify(progress)}\n\n${tail}`,
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const seen = vi.fn();
    await expect(
      client.reviewBranch(
        "https://github.com/example/project",
        "work",
        revision,
        new AbortController().signal,
        undefined,
        undefined,
        { overviewOnly: true },
        seen,
      ),
    ).rejects.toThrow(message);
    expect(seen).toHaveBeenCalledExactlyOnceWith(progress);
  },
);

it("does not restart a review after the host has admitted it and streamed progress", async () => {
  const transport = vi.fn(
    async () =>
      new Response(
        'event: progress\ndata: {"kind":"synthesis"}\n\nevent: error\ndata: {"status":409,"error":"Conflict during review."}\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      ),
  );
  const progress = vi.fn();
  await expect(
    new HttpApiClient(transport).summarisePull(
      "repo",
      7,
      new AbortController().signal,
      undefined,
      undefined,
      undefined,
      {},
      progress,
    ),
  ).rejects.toThrow("Conflict during review.");
  expect(progress).toHaveBeenCalledOnce();
  expect(transport).toHaveBeenCalledOnce();
});

describe("HTTP connection stream", () => {
  it("yields fragmented UTF-8 text before the terminal event and releases the stream on done", async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const canceled = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
      },
      cancel: canceled,
    });

    const transport = vi.fn(async () => new Response(body));
    const signal = new AbortController().signal;
    let onText!: (text: string) => void;
    const received = new Promise<string>((resolve) => {
      onText = resolve;
    });
    const pending = new HttpApiClient(transport).testConnection(onText, signal);
    const text = "ok 🌿\n";
    const event = `: keepalive\r\nevent: text\r\ndata: ${JSON.stringify(text)}\r\n\r\n`;
    for (const byte of encode(event)) stream.enqueue(Uint8Array.of(byte));
    await expect(received).resolves.toBe(text);
    stream.enqueue(encode("event: done\ndata: null\n\n"));
    await expect(pending).resolves.toBeUndefined();
    expect(canceled).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledWith(
      "/api/connection",
      expect.objectContaining({ method: "POST", signal }),
    );
  });

  it.each([
    [
      'event: error\ndata: "Provider unavailable."\n\n',
      "Provider unavailable.",
    ],
    ['event: text\ndata: "Partial output"\n\n', "before completion"],
  ])("rejects non-successful termination: %s", async (event, error) => {
    const api = new HttpApiClient(async () => new Response(event));
    await expect(
      api.testConnection(() => {}, new AbortController().signal),
    ).rejects.toThrow(error);
  });
});

it("never treats a list preview as a completed page if the hosted stream is cut short", async () => {
  const client = new HttpApiClient(
    async () =>
      new Response('event: preview\ndata: {"items":[],"more":false}\n\n', {
        headers: { "Content-Type": "text/event-stream" },
      }),
  );
  const preview = vi.fn();
  await expect(
    client.listPullRequests(
      "repo",
      1,
      undefined,
      undefined,
      undefined,
      preview,
    ),
  ).rejects.toThrow("before completion");
  expect(preview).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "preserves a list throttle before any rows arrive (stream: %s)",
  async (stream) => {
    const failure = {
      status: 429,
      error: "Provider paused",
      retryAfterMs: 120_000,
    };
    const client = new HttpApiClient(async () =>
      stream
        ? new Response(`event: error\ndata: ${JSON.stringify(failure)}\n\n`, {
            headers: { "content-type": "text/event-stream" },
          })
        : Response.json(failure, { status: 429 }),
    );
    await expect(
      client.listPullRequests(
        "repo",
        1,
        undefined,
        undefined,
        undefined,
        stream ? vi.fn() : undefined,
      ),
    ).rejects.toBeInstanceOf(RepositoryRateLimitError);
  },
);
