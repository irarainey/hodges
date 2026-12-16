import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReviewProgress } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { ReviewCache } from "../../../core/src/cache/review-cache";
import { SqliteStore } from "../../../core/src/cache/sqlite-store";
import { summariseSelection } from "../../../core/src/review/selection";
import {
  fileReport,
  fixture,
  gate,
  repo,
  report,
  signal,
} from "../fixtures/review-flow";

afterEach(() => vi.restoreAllMocks());

it("never reuses file reviews from a different panel and rubberducks parent-relative commit evidence", async () => {
  const f = fixture(1, 80);
  const review = (model: string) =>
    f.client.summarisePull(repo, 1, signal(), undefined, model);
  await review("lead");
  f.summariseFile.mockClear();
  await review("lead,peer");
  expect(f.summariseFile.mock.calls.map((call) => call[3])).toEqual([
    "lead",
    "peer",
    "lead",
  ]);
  f.summariseFile.mockClear();
  await review("lead,peer");
  expect(f.summariseFile).not.toHaveBeenCalled();
  const { headCommit } = await f.client.getPullDetails(repo, 1, "lead,peer");
  if (!headCommit) throw Error("Expected current head");
  f.summarisePull.mockClear();
  await f.client.summarisePull(
    repo,
    1,
    signal(),
    { commit: headCommit },
    "lead,peer",
  );
  expect(
    f.summarisePull.mock.calls.map((call) => [call[1].scope, call[3]]),
  ).toEqual([
    ["commit", "lead"],
    ["commit", "peer"],
    ["commit", "lead"],
  ]);
  expect(f.summarisePull.mock.lastCall?.[6]).toHaveLength(2);
  await expect(review("lead,peer,third,fourth")).rejects.toThrow(
    "one to three",
  );
});

it("overlaps bounded GitHub page reads without changing display order", async () => {
  const slowPage = gate();
  const pages: number[] = [];
  const f = fixture(401, 80, undefined, async (url) => {
    expect(url.origin).toBe("https://api.github.com");
    if (url.pathname.endsWith("/files")) {
      const page = Number(url.searchParams.get("page"));
      pages.push(page);
      if (page === 2) await slowPage.promise;
    }
  });
  f.describe("The live description");
  const shown = vi.fn();
  const opening = f.client.getPullDetails(
    repo,
    1,
    undefined,
    undefined,
    signal(),
    shown,
  );
  try {
    await vi.waitFor(() => expect(pages).toEqual([1, 2, 3, 4]));
    expect(shown).toHaveBeenCalledExactlyOnceWith({
      title: "Fixture",
      description: "The live description",
    });
    expect(f.reads.some((path) => path.endsWith("/commits"))).toBe(true);
    expect(f.summariseFile).not.toHaveBeenCalled();
  } finally {
    slowPage.resolve();
  }
  const detail = await opening;
  expect(pages).toEqual([1, 2, 3, 4, 5]);
  expect(detail.files.items.map((f) => f.path)).toEqual(
    Array.from({ length: 401 }, (_, i) => `f${i}.ts`),
  );
});

it("cancels the provider listing when a streamed display read is superseded", async () => {
  const entered = gate();
  const release = gate();
  let providerSignal: AbortSignal | null | undefined;
  const f = fixture(1, 80, undefined, async (url, signal) => {
    if (url.pathname.endsWith("/files")) {
      providerSignal = signal;
      entered.resolve();
      await release.promise;
    }
  });
  const controller = new AbortController();
  const read = f.client.getPullDetails(
    repo,
    1,
    undefined,
    undefined,
    controller.signal,
    vi.fn(),
  );
  const cancelled = expect(read).rejects.toMatchObject({ name: "AbortError" });
  try {
    await entered.promise;
    controller.abort();
    expect(providerSignal?.aborted).toBe(true);
  } finally {
    release.resolve();
  }
  await cancelled;
  expect(f.reads.some((path) => path.endsWith("/reviews"))).toBe(false);
});

it.each([false, true])(
  "starts with retained patches before refilling a large snapshot (push during refill: %s)",
  async (pushed) => {
    const resume = gate();
    const pages: number[] = [];
    let opened = false;
    const f = fixture(210, 18_000, undefined, async (url) => {
      if (opened && url.pathname.endsWith("/files")) {
        pages.push(Number(url.searchParams.get("page")));
        await resume.promise;
      }
    });
    const details = await f.client.getPullDetails(repo, 1);
    expect(details.snapshot).toBeTruthy();
    opened = true;
    f.reads.length = 0;
    const review = f.client.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      { snapshot: details.snapshot, concurrency: 3 },
    );
    const checked = pushed
      ? expect(review).rejects.toThrow("PR changed")
      : expect(review).resolves.toMatchObject({ coverage: { reviewed: 210 } });
    try {
      await vi.waitFor(() => expect(pages).toEqual([2]));
      expect(f.summariseFile.mock.calls.length).toBeGreaterThanOrEqual(100);
      expect(f.summarisePull).not.toHaveBeenCalled();
      expect(f.reads.some((p) => p.endsWith("/commits"))).toBe(false);
      if (pushed) f.push(120);
    } finally {
      resume.resolve();
    }
    await checked;
    if (pushed) {
      expect(f.summarisePull).not.toHaveBeenCalled();
      expect(
        f.summariseFile.mock.calls.some(([, c]) => c.path === "f120.ts"),
      ).toBe(false);
    } else {
      expect(pages).toEqual([2, 3]);
      expect(f.summariseFile).toHaveBeenCalledTimes(210);
      expect(f.summarisePull).toHaveBeenCalledOnce();
    }
  },
);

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
    return fileReport;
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
      expect(events.at(-1)).toMatchObject({
        kind: "model-calls",
        running: 2,
        queued: 0,
      }),
    );
    expect(events.filter((e) => e.kind === "file-start")).toHaveLength(2);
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
      file: expect.objectContaining({
        report: {
          ...fileReport,
          reviewedHead: detail.headCommit,
          reviewedAt: expect.any(Number),
        },
      }),
    }),
  );
  expect(result.coverage?.reviewed).toBe(20);
  expect(events.filter((e) => e.kind === "file-done")).toHaveLength(20);
  expect(events.slice(-3)).toMatchObject([
    { kind: "synthesis", writing: true },
    { kind: "model-calls", running: 1, queued: 0 },
    { kind: "model-calls", running: 0, queued: 0 },
  ]);
  expect(f.reads.filter((p) => p.endsWith("/pulls/1"))).toHaveLength(4); // Open, verify listings, claim the ticket, verify before save.
  expect(f.reads.filter((p) => p.endsWith("/commits"))).toHaveLength(1);
  expect(f.reads.filter((p) => p.endsWith("/reviews"))).toHaveLength(1);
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
  expect(f.reads.filter((p) => p.endsWith("/pulls/1"))).toHaveLength(3);
  expect(f.reads).toHaveLength(5);
  expect(f.summariseFile).toHaveBeenCalledTimes(21);
  expect(f.summarisePull).toHaveBeenCalledTimes(2);
});

it.each([false, true])(
  "reuses unchanged files across a push (previous overview failed: %s)",
  async (failed) => {
    const f = fixture(3, 80);
    if (failed) {
      const error = new Error("Overview interrupted");
      f.summarisePull.mockRejectedValue(error);
      await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow();
      f.summarisePull.mockResolvedValue(report);
    } else {
      await f.client.summarisePull(repo, 1, signal());
    }
    expect(f.summariseFile).toHaveBeenCalledTimes(3);
    f.summariseFile.mockClear();
    f.push(1, 1);
    // The queue can start a review without opening details or knowing the old head.
    const events: ReviewProgress[] = [];
    const result = await f.client.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      { fresh: true },
      (event) => events.push(event),
    );
    expect(
      f.summariseFile.mock.calls.map(([, file]) => file.path).sort(),
    ).toEqual(["f1.ts", "f3.ts"]);
    expect(
      events.flatMap((e) => (e.kind === "file-start" ? [e.path] : [])).sort(),
    ).toEqual(["f1.ts", "f3.ts"]);
    expect(
      events
        .flatMap((e) =>
          e.kind === "file-done" && e.reused ? [e.file.path] : [],
        )
        .sort(),
    ).toEqual(["f0.ts", "f2.ts"]);
    expect(result.coverage).toMatchObject({
      listed: 4,
      reviewed: 4,
      reusedFiles: 2,
    });
  },
);

it("reopens a 160-file review after restart and assesses only the one changed file after a push", async () => {
  const f = fixture(160, 240);
  const dir = mkdtempSync(join(tmpdir(), "hodges-review-restart-"));
  const metrics = vi.fn();
  const run = async () => {
    const db = new SqliteStore(join(dir, "cache.db"));
    try {
      return await summariseSelection(f, {
        grant: { url: repo, auth: "github" },
        credentials: { mode: "github", token: "fixture" },
        number: 1,
        cache: new ReviewCache(db.scope("workspace")),
        execution: { metrics },
        signal: signal(),
      });
    } finally {
      db.close();
    }
  };
  try {
    await run();
    expect(f.summariseFile).toHaveBeenCalledTimes(160);
    expect(metrics.mock.lastCall?.[0]).toMatchObject({
      fileCacheNoHistory: 160,
    });
    f.summariseFile.mockClear();
    f.summarisePull.mockClear();
    f.push(159);
    const after = await run();
    expect(f.summariseFile.mock.calls.map(([, file]) => file.path)).toEqual([
      "f159.ts",
    ]);
    expect(after).toMatchObject({
      coverage: { reviewed: 160, reusedFiles: 159 },
    });
    expect(f.summarisePull).toHaveBeenCalledTimes(1);
    expect(metrics.mock.lastCall?.[0]).toMatchObject({
      fileCacheEvidenceChanged: 1,
      fileCacheHits: 159,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);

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
