import { reviewConcurrency } from "@workspace/core/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { createApp } from "../../src/app/app";
import {
  connect,
  details,
  github,
  login,
  origin,
} from "../fixtures/repository";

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
      scope: "whole PR",
    }),
    expect.any(AbortSignal),
    undefined,
    "medium",
    undefined,
  );
  expect(model.mock.lastCall?.[1]).not.toHaveProperty("description");
  expect(fetcher.mock.calls.every(([, init]) => init?.method === "GET")).toBe(
    true,
  );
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
    breakdown: {
      risk: { dangerous: 0, risky: 2, medium: 0, low: 0, ok: 0, unrated: 0 },
      byKind: {},
    },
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
