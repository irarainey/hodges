import { reviewConcurrency } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../core/test/risk-fixture";
import { createApp } from "./app";
import {
  connect,
  details,
  fileRequest,
  github,
  login,
  origin,
  queue,
} from "./repository-test-fixture";

afterEach(() => {
  vi.restoreAllMocks();
});

it("shares the host ceiling across sessions and rejects excess requests within a session", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const summarisePull = vi.fn(async () => {
    await gate;
    return {
      summary: "Updates the guide.\n\nOnly the wording changes.",
      level: "low" as const,
      scores: fixtureScores(1),
    };
  });
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile: vi.fn(),
      summarisePull,
    },
    { origin, byokUrls: [] },
  );
  const a = await login(api),
    b = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    Response.json(
      new URL(String(input)).pathname.endsWith("/7")
        ? { number: 7, title: "Guide" }
        : [],
    ),
  );
  for (const cookie of [a, b])
    await connect(api, cookie, { url: github, auth: "github" });
  const request = (Cookie: string) =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7", concurrency: String(reviewConcurrency) })}`,
      { method: "POST", headers: { Cookie } },
    );
  const pending = [
    ...Array.from({ length: reviewConcurrency }, () => request(a)),
    request(b),
  ];
  try {
    await vi.waitFor(() =>
      expect(summarisePull).toHaveBeenCalledTimes(reviewConcurrency),
    );
    expect((await request(a)).status).toBe(409);
    expect(
      (
        await api.request("/api/connection", {
          method: "POST",
          headers: { Cookie: a },
        })
      ).status,
    ).toBe(409);
  } finally {
    release();
  }
  expect((await Promise.all(pending)).every((r) => r.ok)).toBe(true);
  expect(summarisePull).toHaveBeenCalledTimes(reviewConcurrency + 1);
  expect((await request(a)).ok).toBe(true);
});

it("summarises only granted PRs on an explicit POST and does not expose model failures", async () => {
  const report = {
    summary: "Renames the guide.\n\nOnly documentation changed.",
    level: "low",
    scores: fixtureScores(1),
  } as const;
  const model = vi.fn().mockRejectedValue(new Error("private SDK response"));
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull: model,
      summariseFile: vi.fn(),
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api);
  const request = (Cookie: string, method = "POST") =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7" })}`,
      { method, headers: { Cookie } },
    );
  expect((await request("")).status).toBe(401);
  expect((await request(cookie)).status).toBe(403);
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      return Response.json(
        path.endsWith("/pulls/7")
          ? { number: 7, title: "Rename guide", body: "Selected PR" }
          : [],
      );
    });
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  expect((await details(api, cookie, github)).ok).toBe(true);
  expect((await request(cookie, "GET")).ok).toBe(false);
  expect(model).not.toHaveBeenCalled();
  const failed = await request(cookie);
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain("private SDK response");
  model.mockResolvedValue(report);
  expect(await (await request(cookie)).json()).toMatchObject({
    level: "unrated",
    coverage: { reviewed: 0, listed: 0 },
  });
  expect(model).toHaveBeenLastCalledWith(
    expect.objectContaining({ mode: "github" }),
    expect.objectContaining({
      title: "Rename guide",
      description: "Selected PR",
    }),
    expect.any(AbortSignal),
    undefined,
    "medium",
    undefined,
  );
  expect(fetcher.mock.calls.every(([, init]) => init?.method === "GET")).toBe(
    true,
  );
});

it("restores reviews for this session and head and reuses only verified files on a new commit", async () => {
  let head = "a".repeat(40);
  const unknown = { score: null, reason: "Only a heading is shown." };
  const pull = {
    level: "ok",
    summary: "Updated the guide.\n\nThe heading now names the action.",
    scores: {
      safety: unknown,
      completeness: unknown,
      clarity: { score: 0, reason: "The heading is readable." },
    },
  } as const;
  const file = {
    level: pull.level,
    scores: pull.scores,
    summary: "Added a heading.\n\nReaders see the action before its steps.",
    findings: [],
  };
  const updated = { ...pull, summary: "A fresh assessment." };
  const coverage = {
    reviewed: 1,
    listed: 1,
    partialDiffs: 0,
    listTruncated: false,
  };
  const summarisePull = vi
    .fn()
    .mockResolvedValueOnce(pull)
    .mockResolvedValueOnce(updated)
    .mockRejectedValue(new Error("offline"));
  const summariseFile = vi.fn().mockResolvedValue(file);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summarisePull,
      summariseFile,
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const path = new URL(String(address)).pathname;
    const row = {
      number: 7,
      title: "Guide",
      head: { sha: head, ref: "docs" },
      base: { ref: "main" },
    };
    if (path.endsWith("/pulls")) return Response.json([row]);
    if (path.endsWith("/pulls/7")) return Response.json(row);
    if (path.endsWith("/files"))
      return Response.json([
        { filename: "guide.md", status: "modified", patch: "+# Guide" },
      ]);
    return Response.json([]);
  });
  const open = async (session = cookie) =>
    (await details(api, session, github)).json();
  const generate = (model?: string, length?: string) =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7", ...(model && { model }), ...(length && { length }) })}`,
      { method: "POST", headers: { Cookie: cookie } },
    );
  expect((await connect(api, cookie, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  expect((await open()).cached).toBeUndefined();
  const listed = async (session = cookie, model?: string, length?: string) =>
    (await (await queue(api, session, github, 1, model, length)).json())
      .items[0];
  expect((await listed()).reviewLevel).toBeUndefined();
  expect((await generate()).ok).toBe(true);
  const summary = await listed();
  expect(summary.reviewLevel).toBe("ok");
  expect(summary.reviewQualifier).toBeUndefined();
  const { fingerprint } = await (
    await fileRequest(api, cookie, github, "guide.md")
  ).json();
  const reviewedAt = expect.any(Number);
  const files = [
    { path: "guide.md", fingerprint, report: { ...file, reviewedAt } },
  ];
  expect((await open()).cached).toEqual({
    pull: { ...pull, coverage, reviewedAt },
    files,
  });
  expect(summarisePull).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      title: "Guide",
      changes: [
        {
          path: "guide.md",
          status: "modified",
          patch: "+# Guide",
          partial: false,
          review: {
            summary: file.summary,
            scores: file.scores,
            findings: file.findings,
          },
        },
      ],
    }),
    expect.any(AbortSignal),
    undefined,
    "medium",
    undefined,
  );
  expect(summariseFile).toHaveBeenCalledOnce();
  expect(
    (await fileRequest(api, cookie, github, "guide.md", fingerprint)).ok,
  ).toBe(true);
  expect((await open()).cached).toEqual({
    pull: { ...pull, coverage, reviewedAt, previous: true },
    files,
  });
  expect(summarisePull).toHaveBeenCalledOnce();
  expect(summariseFile).toHaveBeenCalledTimes(2);

  expect((await generate()).ok).toBe(true);
  expect((await generate()).ok).toBe(false);
  const reusedCoverage = { ...coverage, reusedFiles: 1 };
  expect((await open()).cached).toEqual({
    pull: { ...updated, coverage: reusedCoverage, reviewedAt },
    files,
  });
  expect(summariseFile).toHaveBeenCalledTimes(2);
  const other = await login(api);
  expect((await connect(api, other, { url: github, auth: "github" })).ok).toBe(
    true,
  );
  expect((await open(other)).cached).toBeUndefined();
  expect((await listed(other)).reviewLevel).toBeUndefined();

  const chosen = "other-model";
  expect((await generate(undefined, "huge")).status).toBe(400);
  expect(await listed(cookie, undefined, "short")).toMatchObject({
    reviewLevel: "ok",
    reviewQualifier: "Previous review",
  });
  const shortDetails = async () =>
    (await details(api, cookie, github, 7, undefined, "short")).json();
  expect((await shortDetails()).cached).toMatchObject({
    pull: { ...updated, previous: true },
    files: [{ path: "guide.md", report: { previous: true } }],
  });
  const shortFile = { ...file, summary: "Short file review" };
  const shortPull = { ...pull, summary: "Short PR review" };
  summariseFile.mockResolvedValueOnce(shortFile);
  expect(
    (
      await fileRequest(
        api,
        cookie,
        github,
        "guide.md",
        fingerprint,
        undefined,
        "short",
      )
    ).ok,
  ).toBe(true);
  expect(summariseFile.mock.lastCall?.[4]).toBe("short");
  summarisePull.mockResolvedValueOnce(shortPull);
  expect((await generate(undefined, "short")).ok).toBe(true);
  expect(summarisePull.mock.lastCall?.[4]).toBe("short");
  expect((await shortDetails()).cached).toMatchObject({
    pull: shortPull,
    files: [{ report: shortFile }],
  });
  expect((await listed(cookie, undefined, "short")).reviewLevel).toBe("ok");
  expect(
    (await (await details(api, cookie, github, 7, undefined, "medium")).json())
      .cached,
  ).toEqual({
    pull: { ...updated, coverage: reusedCoverage, reviewedAt },
    files,
  });
  expect((await listed(cookie, chosen)).reviewQualifier).toBe(
    "Previous review",
  );
  const forModel = async () =>
    (await details(api, cookie, github, 7, chosen)).json();
  expect((await forModel()).cached.pull).toMatchObject({
    ...shortPull,
    previous: true,
  });
  expect((await generate("invalid model")).status).toBe(400);
  summarisePull.mockResolvedValueOnce(pull);
  expect((await generate(chosen)).ok).toBe(true);
  expect((await listed(cookie, chosen)).reviewLevel).toBe("ok");
  expect(summarisePull.mock.lastCall?.[3]).toBe(chosen);
  expect(summariseFile.mock.lastCall?.[3]).toBe(chosen);
  expect((await forModel()).cached).toEqual({
    pull: { ...pull, coverage, reviewedAt, usedModels: [chosen] },
    files: [
      {
        path: "guide.md",
        fingerprint,
        report: { ...file, reviewedAt, usedModels: [chosen] },
      },
    ],
  });
  expect((await open()).cached).toEqual({
    pull: { ...updated, coverage: reusedCoverage, reviewedAt },
    files,
  });

  // A late result for the old head must not repopulate the invalidated cache.
  let finish!: (value: typeof pull) => void;
  let started!: () => void;
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  summarisePull.mockImplementationOnce(() => {
    started();
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const oldReview = generate();
  await running;
  // Same metadata, returned commit list and file patch; only the provider tip changes.
  head = "b".repeat(40);
  expect(await listed()).toMatchObject({
    reviewLevel: "ok",
    reviewQualifier: "Previous review",
  });
  const historical = (await open()).cached;
  expect(historical).toMatchObject({
    outdatedHead: "a".repeat(40),
    pull: { ...pull, previous: true },
    files: [{ report: { previous: true } }],
  });
  finish(pull);
  const stale = await oldReview;
  expect(stale.status).toBe(400);
  expect(await stale.text()).toContain("PR changed");
  expect((await open()).cached).toEqual(historical);
  const fileCalls = summariseFile.mock.calls.length;
  summarisePull.mockResolvedValueOnce(pull);
  expect((await generate()).ok).toBe(true);
  expect(summariseFile).toHaveBeenCalledTimes(fileCalls);
  expect((await open()).cached).toEqual({
    pull: { ...pull, coverage: reusedCoverage, reviewedAt },
    files,
  });
  head = "a".repeat(40);
  expect((await open()).cached.pull.previous).toBe(true);
  expect((await forModel()).cached.pull.previous).toBe(true);
});

it("does not publish a combined review after a file failure and reuses finished work on retry", async () => {
  const report = {
    level: "risky",
    summary:
      "Changed an interface.\n\nCallers now get an ID instead of the object.",
    scores: {
      ...fixtureScores(null),
      correctness: {
        score: 3,
        reason: "A caller uses the changed interface.",
      },
    },
  } as const;
  const file = { ...report, findings: [] };
  const summariseFile = vi
    .fn()
    .mockResolvedValueOnce(file)
    .mockRejectedValue(new Error("private model failure"));
  const summarisePull = vi.fn().mockResolvedValue(report);
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      summarisePull,
    },
    { origin, byokUrls: [] },
  );
  const cookie = await login(api);
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/7"))
      return Response.json({
        number: 7,
        title: "Interface",
        body: "Keep old callers working",
        head: { sha: "tip" },
        changed_files: 4,
      });
    if (path.endsWith("/files"))
      return Response.json([
        { filename: "writer.ts", status: "modified", patch: "-name\n+id" },
        {
          filename: "reader.ts",
          status: "modified",
          patch: "+read(id)",
          additions: 1,
        },
        { filename: "icon.svg", status: "added", patch: "+<svg/>" },
      ]);
    return Response.json([]);
  });
  await connect(api, cookie, { url: github, auth: "github" });
  const generate = () =>
    api.request(
      `/api/repositories/summary?${new URLSearchParams({ url: github, pull: "7" })}`,
      { method: "POST", headers: { Cookie: cookie } },
    );
  expect((await generate()).ok).toBe(false);
  expect(summarisePull).not.toHaveBeenCalled();
  summariseFile.mockResolvedValue(file);
  const result = await (await generate()).json();
  expect(result.coverage).toEqual({
    listed: 2,
    excludedFiles: 1,
    reviewed: 2,
    reusedFiles: 1,
    partialDiffs: 0,
    listTruncated: true,
  });
  expect(summariseFile.mock.calls.map(([, change]) => change.path)).toEqual([
    "writer.ts",
    ...Array(5).fill("reader.ts"),
  ]);
  const evidence = {
    summary: report.summary,
    scores: report.scores,
    findings: file.findings,
  };
  expect(
    result.fileReviews.find(
      (file: { path: string }) => file.path === "reader.ts",
    )?.report.partialDiff,
  ).toBeUndefined();
  expect(summarisePull.mock.calls[0][1]).toMatchObject({
    description: "Keep old callers working",
    scope: "whole PR",
    partial: true,
    changes: [
      { path: "writer.ts", patch: "-name\n+id", review: evidence },
      {
        path: "reader.ts",
        patch: "+read(id)",
        partial: false,
        review: evidence,
      },
    ],
  });
});
