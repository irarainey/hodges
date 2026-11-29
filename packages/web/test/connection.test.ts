import type { FileFinding } from "@workspace/core/contracts";
import { describe, expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { HttpApiClient } from "../src/api/http";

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

describe("review stream payloads", () => {
  const finding: FileFinding = {
    area: "correctness",
    kind: "failure",
    side: "after",
    startLine: 7,
    endLine: 8,
    comment:
      "Interrupted jobs remain stuck because this path never resets the flag.",
  };
  const scores = {
    ...fixtureScores(1),
    correctness: { score: 3, reason: "Interrupted jobs can remain stuck." },
  };
  const pull = {
    summary: "Changes job dispatch.\n\nInterrupted jobs can remain stuck.",
    scores,
    level: "risky",
  };
  const file = { ...pull, findings: [finding] };
  const selection = { path: "jobs.ts", fingerprint: "f".repeat(64) };
  const fileDone = (report: unknown) => ({
    kind: "file-done",
    file: { ...selection, report },
  });
  const event = (kind: string, payload: unknown) =>
    `event: ${kind}\ndata: ${JSON.stringify(payload)}\n\n`;
  function read(body: string, standalone: boolean, progress = vi.fn()) {
    const client = new HttpApiClient(
      async () =>
        new Response(body, {
          headers: { "Content-Type": "text/event-stream" },
        }),
    );
    return client.summarisePull(
      "repo",
      1,
      new AbortController().signal,
      standalone ? selection : undefined,
      undefined,
      undefined,
      {},
      progress,
    );
  }
  it("preserves file findings in standalone results and in PR progress", async () => {
    await expect(read(event("done", file), true)).resolves.toEqual(file);
    const progress = vi.fn();
    await expect(
      read(
        event("progress", fileDone(file)) + event("done", pull),
        false,
        progress,
      ),
    ).resolves.toEqual(pull);
    expect(progress).toHaveBeenCalledExactlyOnceWith(fileDone(file));
  });
  it("accepts four line notes when each supports a different serious area", async () => {
    const scores = fixtureScores(3);
    const four = {
      ...file,
      scores,
      findings: Object.keys(scores).map((area, i) => ({
        ...finding,
        area,
        startLine: i + 1,
        endLine: i + 1,
      })),
    };
    await expect(read(event("done", four), true)).resolves.toEqual(four);
  });
  it("accepts a settings review inside a mixed PR but not a mixed scorecard as a file review", async () => {
    const ok = { score: 0, reason: "No change to this behaviour." };
    const config = {
      ...file,
      scores: {
        validity: ok,
        compatibility: ok,
        exposure: {
          score: 3,
          reason: "The service now accepts anonymous requests.",
        },
        operations: ok,
      },
      findings: [
        {
          ...finding,
          area: "exposure",
          kind: "access",
          comment: "The service now accepts anonymous requests.",
        },
      ],
    };
    const mixed = {
      ...pull,
      scores: {
        outcome: ok,
        alignment: ok,
        protection: config.scores.exposure,
        recovery: ok,
      },
    };
    const progress = vi.fn();
    const fileEvent = {
      kind: "file-done",
      file: { ...selection, path: "service.yaml", report: config },
    };
    await expect(
      read(
        event("progress", fileEvent) + event("done", mixed),
        false,
        progress,
      ),
    ).resolves.toEqual(mixed);
    expect(progress).toHaveBeenCalledWith(fileEvent);
    await expect(
      read(event("done", { ...mixed, findings: [] }), true),
    ).rejects.toThrow("Invalid review event");
  });
  it("rejects a cached PR substituted for a file when reopening details", async () => {
    const client = new HttpApiClient(async () =>
      Response.json({
        cached: { pull, files: [{ ...selection, report: pull }] },
      }),
    );
    await expect(client.getPullDetails("repo", 1)).rejects.toThrow(
      "Invalid cached review",
    );
  });
  it.each([
    ["file instead of a PR", "done", file, false],
    ["PR instead of a file", "done", pull, true],
    [
      "legacy rating section",
      "done",
      { ...file, rationale: "Extra section." },
      true,
    ],
    [
      "single-paragraph file review",
      "done",
      { ...file, summary: "Changes dispatch." },
      true,
    ],
    ["incorrect PR label", "done", { ...pull, level: "dangerous" }, false],
    ["malformed PR coverage", "done", { ...pull, coverage: {} }, false],
    [
      "incorrect file label",
      "progress",
      fileDone({ ...file, level: "dangerous" }),
      false,
    ],
    ["PR in file progress", "progress", fileDone(pull), false],
    [
      "PR in completed file list",
      "done",
      { ...pull, fileReviews: [{ ...selection, report: pull }] },
      false,
    ],
    [
      "finding on a low-scoring area",
      "done",
      { ...file, findings: [{ ...finding, area: "maintainability" }] },
      true,
    ],
    [
      "awareness as a finding",
      "done",
      { ...file, findings: [{ ...finding, kind: "awareness" }] },
      true,
    ],
    [
      "finding outside the scorecard",
      "done",
      { ...file, findings: [{ ...finding, area: "clarity" }] },
      true,
    ],
    [
      "too many findings",
      "done",
      { ...file, findings: Array(4).fill(finding) },
      true,
    ],
  ] as const)("rejects %s", async (_, kind, payload, standalone) => {
    const progress = vi.fn();
    await expect(
      read(event(kind, payload), standalone, progress),
    ).rejects.toThrow("Invalid review event");
    expect(progress).not.toHaveBeenCalled();
  });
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
