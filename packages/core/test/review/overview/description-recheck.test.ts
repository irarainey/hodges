import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { ReviewCache } from "../../../src/cache/review-cache";
import { SqliteStore } from "../../../src/cache/sqlite-store";
import type { PullAssessments } from "../../../src/contracts/analysis-engine";
import type { ReviewProgress } from "../../../src/contracts/review-options";
import { queueStamp } from "../../../src/pulls/list/item";
import { descriptionKey } from "../../../src/pulls/revision";
import { summariseSelection } from "../../../src/review/selection";
import { fixtureScores } from "../../fixtures/risk-scores";

const request = {
  grant: { url: "https://github.com/example/recheck", auth: "github" },
  credentials: { mode: "github", token: "fixture" },
  number: 1,
  signal: new AbortController().signal,
} as const;
const aggregate = {
  scores: fixtureScores(0),
  summary: "Overview.",
  level: "ok",
} as const;
const pr = {
  number: 1,
  title: "Changes",
  body: "Original wording",
  head: { sha: "1".repeat(40) },
  base: { sha: "2".repeat(40), ref: "main" },
};

function repository(count: number) {
  const pull = { ...pr };
  const blobs = new Map<string, string>();
  const files = Array.from({ length: count }, (_, i) => {
    const text = `next${i}\n`;
    const sha = createHash("sha1")
      .update(`blob ${text.length}\0${text}`)
      .digest("hex");
    blobs.set(sha, text);
    return {
      filename: `file${i}.ts`,
      status: "modified",
      sha,
      patch: `@@ -1 +1 @@\n-previous\n+next${i}`,
    };
  });
  const deniedBlobs = new Set<string>();
  let commitAllowed = true;
  const reads: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const url = new URL(String(address));
    reads.push(url.pathname);
    if (url.pathname.endsWith("/1")) return Response.json(pull);
    if (url.pathname.endsWith("/commits")) return Response.json([]);
    if (url.pathname.endsWith("/files")) {
      const offset = (Number(url.searchParams.get("page")) - 1) * 100;
      return Response.json(files.slice(offset, offset + 100), {
        headers: offset + 100 < count ? { link: '<unused>; rel="next"' } : {},
      });
    }
    if (url.pathname.endsWith(`/git/commits/${pr.head.sha}`))
      return Response.json(
        { sha: pr.head.sha },
        { status: commitAllowed ? 200 : 403 },
      );
    if (url.pathname.includes("/git/blobs/")) {
      const text = blobs.get(url.pathname.slice(-40));
      if (text)
        return new Response(text, {
          status: deniedBlobs.has(url.pathname.slice(-40)) ? 403 : 200,
        });
    }
    throw new Error("Unexpected provider read");
  });
  const engine = {
    summariseFile: vi.fn<PullAssessments["summariseFile"]>(
      async (_, change) => ({
        ...aggregate,
        summary: `Review of ${change.path}.`,
        findings: [],
      }),
    ),
    summarisePull: vi.fn(async () => aggregate),
    checkDescription: vi.fn<NonNullable<PullAssessments["checkDescription"]>>(
      async () => ({
        verdict: "Clear",
        explanation: {
          reason: "The wording matches the revised file contents.",
        },
      }),
    ),
  };
  const key = () =>
    descriptionKey({
      revision: JSON.stringify([pull.head.sha, pull.base.sha]),
      title: pull.title,
      description: pull.body,
    });
  return {
    engine,
    reads,
    files,
    pull,
    key,
    blobReads: () =>
      reads.filter((path) => path.includes("/git/blobs/")).length,
    deniedBlobs,
    commitAllowed: (allowed: boolean) => {
      commitAllowed = allowed;
    },
  };
}
afterEach(() => vi.restoreAllMocks());

it("distinguishes a verified GitHub move from a hidden edit or unreadable original", async () => {
  const text = "save()\n";
  const sha = createHash("sha1")
    .update(`blob ${text.length}\0${text}`)
    .digest("hex");
  const ancestor = "a".repeat(40);
  let before = text;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const url = new URL(String(address));
    if (url.pathname.endsWith("/1")) return Response.json(pr);
    if (url.pathname.endsWith("/commits")) return Response.json([]);
    if (url.pathname.endsWith("/files"))
      return Response.json([
        {
          filename: "store.ts",
          previous_filename: "old.ts",
          status: "renamed",
          additions: 0,
          deletions: 0,
          sha,
        },
      ]);
    if (url.pathname.endsWith(`/git/blobs/${sha}`)) return new Response(text);
    if (url.pathname.includes("/compare/"))
      return Response.json({ merge_base_commit: { sha: ancestor } });
    if (
      url.pathname.endsWith("/contents/old.ts") &&
      url.searchParams.get("ref") === ancestor
    )
      return before
        ? new Response(before)
        : new Response(null, { status: 403 });
    throw Error("Unexpected provider read");
  });
  const engine = {
    summariseFile: vi.fn<PullAssessments["summariseFile"]>(async () => ({
      ...aggregate,
      findings: [],
    })),
    summarisePull: vi.fn<PullAssessments["summarisePull"]>(
      async () => aggregate,
    ),
    checkDescription: vi.fn<NonNullable<PullAssessments["checkDescription"]>>(
      async () => ({
        verdict: "Clear",
        explanation: { reason: "The description explains the move." },
      }),
    ),
  };
  await summariseSelection(engine, request);
  expect(engine.checkDescription.mock.calls[0][1].files[0]).toMatchObject({
    path: "store.ts",
    previousPath: "old.ts",
    status: "renamed",
  });
  expect(engine.summarisePull.mock.calls[0][1].changes[0]).toMatchObject({
    patch: "similarity index 100%\nrename from old.ts\nrename to store.ts",
  });
  before = "discard()\n";
  await summariseSelection(engine, request);
  expect(engine.summarisePull.mock.calls[1][1].changes[0]).toMatchObject({
    patch: expect.stringContaining("-discard()\n+save()"),
  });
  before = "";
  await summariseSelection(engine, request);
  expect(engine.summariseFile).toHaveBeenCalledTimes(2);
  expect(engine.summarisePull.mock.calls[2][1].changes[0]).toMatchObject({
    previousPath: "old.ts",
    unavailable: expect.any(String),
  });
});

it("finishes the same file pass when polling sees edited wording and uses the new wording for synthesis", async () => {
  const f = repository(2);
  const cache = new ReviewCache();
  f.engine.summariseFile.mockImplementationOnce(async () => {
    f.pull.title = "Updated title";
    f.pull.body = "Updated body";
    cache.rating(request.grant.url, 1, queueStamp(f.pull, true));
    return { ...aggregate, findings: [] };
  });
  const result = await summariseSelection(f.engine, {
    ...request,
    cache,
    execution: { concurrency: 1 },
  });
  expect(result).toMatchObject({
    coverage: { reviewed: 2 },
    descriptionCheck: { key: f.key() },
  });
  expect(f.engine.checkDescription.mock.calls[0][1]).toMatchObject({
    title: f.pull.title,
    description: f.pull.body,
  });
  expect(f.engine.summariseFile).toHaveBeenCalledTimes(2);
  expect(
    cache.rating(request.grant.url, 1, queueStamp(f.pull, true)),
  ).toMatchObject({ descriptionCheck: { key: f.key() } });
});

it("rechecks a paginated, cold-cache PR with identical file evidence but no individual blob reads", async () => {
  const count = 150;
  const f = repository(count);
  const db = new SqliteStore(":memory:");
  try {
    const store = db.scope("fixture");
    const saved = await summariseSelection(f.engine, {
      ...request,
      cache: new ReviewCache(store),
    });
    expect(f.blobReads()).toBe(count);
    const original = f.engine.checkDescription.mock.calls[0][1];
    f.pull.body = "Updated wording";
    f.reads.length = 0;
    const progress: ReviewProgress[] = [];
    const reviewed = await summariseSelection(f.engine, {
      ...request,
      cache: new ReviewCache(store),
      execution: {
        resumeDescription: f.key(),
        progress: (e) => {
          progress.push(e);
        },
      },
    });
    expect(f.blobReads()).toBe(0);
    expect(f.reads.filter((p) => p.includes("/git/commits/"))).toHaveLength(1);
    expect(f.reads.filter((p) => p.endsWith("/files"))).toHaveLength(0);
    expect(reviewed).toMatchObject({
      reviewedAt: saved.reviewedAt,
      coverage: saved.coverage,
    });
    expect(f.engine.checkDescription.mock.lastCall?.[1]).toEqual({
      ...original,
      description: f.pull.body,
    });
    expect(progress).toMatchObject([
      { kind: "checking-description" },
      { kind: "model-calls", running: 1, queued: 0 },
      { kind: "model-calls", running: 0, queued: 0 },
    ]);
    expect(f.engine.summariseFile).toHaveBeenCalledTimes(count);
    expect(f.engine.summarisePull).toHaveBeenCalledOnce();
  } finally {
    db.close();
  }
});

it("falls back per file for uncertain context and rejects changed fingerprints or revoked Contents access", async () => {
  const f = repository(2);
  const cache = new ReviewCache();
  const recheck = () =>
    summariseSelection(f.engine, {
      ...request,
      cache,
      execution: { resumeDescription: f.key(), fresh: true },
    });
  f.deniedBlobs.add(f.files[0].sha);
  await summariseSelection(f.engine, { ...request, cache });
  f.deniedBlobs.clear();
  f.reads.length = 0;
  await expect(recheck()).rejects.toThrow(/no longer match/);
  expect(f.blobReads()).toBe(1);
  await summariseSelection(f.engine, { ...request, cache });
  const original = { ...f.files[0] };
  f.files[0].sha = f.files[1].sha;
  await expect(recheck()).rejects.toThrow(/no longer match/);
  f.files[0].sha = original.sha;
  f.files[0].patch = "@@ -1 +1 @@\n-other base\n+next0";
  await expect(recheck()).rejects.toThrow(/no longer match/);
  f.files[0].patch = original.patch;
  f.commitAllowed(false);
  await expect(recheck()).rejects.toThrow(/Contents: Read-only/);
  expect(f.engine.checkDescription).toHaveBeenCalledTimes(2);
});

it("does not publish an interrupted wording check or reuse the overview for another profile or base", async () => {
  const f = repository(1);
  const cache = new ReviewCache();
  await summariseSelection(f.engine, { ...request, cache });
  f.pull.body = "Updated wording";
  const execution = { resumeDescription: f.key() };
  const controller = new AbortController();
  f.engine.checkDescription.mockImplementationOnce(async () => {
    controller.abort();
    return {
      verdict: "Incorrect",
      explanation: { reason: "Must not be saved." },
    };
  });
  await expect(
    summariseSelection(f.engine, {
      ...request,
      cache,
      execution,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  await expect(
    summariseSelection(f.engine, {
      ...request,
      cache,
      execution,
      guidance: { repository: "Different review settings" },
    }),
  ).rejects.toThrow(/no longer matches/);
  await expect(
    summariseSelection(f.engine, {
      ...request,
      cache,
      execution,
    }),
  ).resolves.toMatchObject({ descriptionCheck: { verdict: "Clear" } });
  f.pull.base = { ...f.pull.base, sha: "3".repeat(40) };
  await expect(
    summariseSelection(f.engine, {
      ...request,
      cache,
      execution: { resumeDescription: f.key() },
    }),
  ).rejects.toThrow(/no longer matches/);
  expect(f.engine.checkDescription).toHaveBeenCalledTimes(3);
});
