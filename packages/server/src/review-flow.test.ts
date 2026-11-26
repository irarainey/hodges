import type { AnalysisEngine, ReviewProgress } from "@workspace/core/contracts";
import { ReviewFormatError } from "@workspace/core/pull-report";
import { RepositoryAccessError } from "@workspace/core/repositories";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { HttpApiClient } from "../../web/src/api/http";
import { createApp } from "./app";
import { Sessions } from "./sessions";

const repo = "https://github.com/example/fixture";
const report = {
  level: "risky",
  scores: {
    ...fixtureScores(1),
    correctness: {
      score: 3,
      reason: "The new path can leave jobs unfinished after a restart.",
    },
  },
  summary: "Fixture change.",
  rationale: "Fixture evidence.",
} as const;
const signal = () => new AbortController().signal;
afterEach(() => vi.restoreAllMocks());

function fixture(
  count: number,
  chars: number,
  file: AnalysisEngine["summariseFile"] = async () => report,
  beforeRead?: (url: URL) => Promise<void>,
) {
  const sessions = new Sessions();
  const cookie = sessions.create({ mode: "github", token: "fixture" });
  const session = sessions.get(cookie);
  if (!session) throw new Error("Expected fixture session");
  session.repositories.set(repo, { url: repo, auth: "github" });
  let version = 0;
  let description = "";
  const reads: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const url = new URL(String(address));
    reads.push(url.pathname);
    await beforeRead?.(url);
    if (url.pathname.endsWith("/pulls")) return Response.json([]);
    if (url.pathname.endsWith("/files"))
      return Response.json(
        Array.from({ length: count }, (_, i) => ({
          filename: `f${i}.ts`,
          status: "modified",
          patch: `+${(version && !i ? "b" : "a").repeat(chars - 1)}`,
        })),
      );
    if (url.pathname.endsWith("/commits")) return Response.json([]);
    if (url.pathname.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "Fixture",
        body: description,
        head: { sha: `tip${version}` },
        base: { sha: "base", ref: "main" },
      });
    throw Error("Unexpected fixture read");
  });
  const summarisePull = vi.fn<AnalysisEngine["summarisePull"]>(
    async () => report,
  );
  const summariseFile = vi.fn(file);
  const app = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      summarisePull,
    },
    { byokUrls: [] },
    sessions,
  );
  const client = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", `session=${cookie}`);
    return app.request(String(path), { ...init, headers });
  });
  return {
    client,
    reads,
    describe: (body: string) => {
      description = body;
    },
    summarisePull,
    summariseFile,
    push: () => {
      version++;
    },
  };
}

it("opens and reviews one snapshot, streams progress before completion, and verifies reusable file evidence after a push", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let active = 0;
  let peak = 0;
  const f = fixture(20, 80, async () => {
    peak = Math.max(peak, ++active);
    await gate;
    active--;
    return report;
  });
  const detail = await f.client.getPullDetails(repo, 1);
  const events: ReviewProgress[] = [];
  const start = f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    { snapshot: detail.snapshot, concurrency: 2 },
    (e) => events.push(e),
  );
  try {
    await vi.waitFor(() =>
      expect(events.filter((e) => e.kind === "file-start")).toHaveLength(2),
    );
    expect(events[0]).toMatchObject({ kind: "files-listed", total: 20 });
    expect(f.summarisePull).not.toHaveBeenCalled();
  } finally {
    release();
  }
  const result = await start;
  expect(peak).toBe(2);
  expect(result).toMatchObject(report);
  expect(events).toContainEqual(
    expect.objectContaining({
      kind: "file-done",
      file: expect.objectContaining({ report }),
    }),
  );
  expect(result.coverage?.reviewed).toBe(20);
  expect(events.filter((e) => e.kind === "file-done")).toHaveLength(20);
  expect(events.at(-1)?.kind).toBe("synthesis");
  expect(f.reads).toHaveLength(5);
  expect(f.reads.filter((p) => p.endsWith("/files"))).toHaveLength(1);
  expect(f.summariseFile).toHaveBeenCalledTimes(20);
  expect(f.summarisePull).toHaveBeenCalledOnce();
  const reopened = await f.client.getPullDetails(repo, 1);
  expect(reopened.cached?.pull).toMatchObject(report);
  f.push();
  f.reads.length = 0;
  // The handoff is for the old head; the host must take a new snapshot.
  await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    { snapshot: reopened.snapshot },
    vi.fn(),
  );
  expect(f.reads).toHaveLength(4);
  expect(f.summariseFile).toHaveBeenCalledTimes(21);
  expect(f.summarisePull).toHaveBeenCalledTimes(2);
});

it("runs queue reviews with bounded parallelism and regenerates only the final synthesis on a warm large PR", async () => {
  let active = 0,
    peak = 0;
  const f = fixture(20, 24_000, async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return report;
  });
  await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    { concurrency: 5 },
    vi.fn(),
  );
  expect(peak).toBe(5);
  expect(f.reads).toHaveLength(4);
  expect(
    f.summarisePull.mock.calls.filter(([, e]) => e.scope === "group"),
  ).toHaveLength(20);
  expect(f.summariseFile).toHaveBeenCalledTimes(20);
  f.summarisePull.mockClear();
  await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    undefined,
    vi.fn(),
  );
  expect(f.summariseFile).toHaveBeenCalledTimes(20);
  expect(f.summarisePull.mock.calls.map(([, e]) => e.scope)).toEqual([
    "whole PR",
  ]);
});

it("applies a lower limit mid-review and cancels queued work without publishing a PR", async () => {
  const release: (() => void)[] = [];
  const f = fixture(8, 80, async (_, __, lifetime) => {
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(lifetime.reason);
      lifetime.addEventListener("abort", abort, { once: true });
      release.push(() => {
        lifetime.removeEventListener("abort", abort);
        resolve();
      });
    });
    return report;
  });
  const request = new AbortController();
  const reviewing = f.client.summarisePull(
    repo,
    1,
    request.signal,
    undefined,
    undefined,
    undefined,
    { concurrency: 2 },
    vi.fn(),
  );
  const rejected = expect(reviewing).rejects.toThrow();
  try {
    await vi.waitFor(() => expect(release).toHaveLength(2));
    await f.client.setReviewConcurrency(1);
    release[0]();
    release[1]();
    await vi.waitFor(() => expect(release).toHaveLength(3));
  } finally {
    request.abort();
  }
  await rejected;
  expect(f.summarisePull).not.toHaveBeenCalled();
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeUndefined();
  expect(f.summariseFile).toHaveBeenCalledTimes(3);
});

it("passes missing queue access to the browser as a reconnect action", async () => {
  const f = fixture(1, 80);
  await f.client.removeRepository(repo);
  await expect(f.client.listPullRequests(repo, 1)).rejects.toBeInstanceOf(
    RepositoryAccessError,
  );
});

it("shows reviewers a recovery message instead of model correction instructions", async () => {
  const f = fixture(1, 80, async () => {
    throw new ReviewFormatError("Return only summary, scores and rationale.");
  });
  const events: ReviewProgress[] = [];
  const message =
    "The model returned a review Hodges couldn’t read. Try the review again.";
  await expect(
    f.client.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      {},
      (e) => events.push(e),
    ),
  ).rejects.toThrow(message);
  expect(events).toContainEqual(
    expect.objectContaining({ kind: "file-error", message }),
  );
});

it("keeps the session's saved limit when the review request omits it", async () => {
  let active = 0;
  let peak = 0;
  const f = fixture(8, 80, async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return report;
  });
  await f.client.setReviewConcurrency(1);
  const result = await f.client.summarisePull(repo, 1, signal());
  expect(result.coverage?.reviewed).toBe(8);
  expect(peak).toBe(1);
});

it("does not reuse a revoked grant's in-flight snapshot after reconnection", async () => {
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = fixture(1, 80, undefined, async (url) => {
    if (url.pathname.endsWith("/files")) await delayed;
  });
  const reviewing = f.client.summarisePull(repo, 1, signal());
  const rejected = expect(reviewing).rejects.toThrow();
  try {
    await vi.waitFor(() =>
      expect(f.reads.some((p) => p.endsWith("/files"))).toBe(true),
    );
    await f.client.removeRepository(repo);
    await f.client.connectRepository({ url: repo, auth: "github" });
  } finally {
    release();
  }
  await rejected;
  expect(f.summariseFile).not.toHaveBeenCalled();
  expect((await f.client.getPullDetails(repo, 1)).cached).toBeUndefined();
});

it("rejects a changed description even when the provider's queue stamp prefix is unchanged", async () => {
  const prefix = "a".repeat(3200);
  const f = fixture(1, 80, async () => {
    f.describe(`${prefix}new intent`);
    return report;
  });
  f.describe(`${prefix}old intent`);
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow(
    "PR changed",
  );
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeUndefined();
});
