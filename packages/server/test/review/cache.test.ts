import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../../src/app/app";
import {
  connect,
  details,
  fileRequest,
  github,
  login,
  origin,
  queue,
} from "../fixtures/repository";

afterEach(() => {
  vi.restoreAllMocks();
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
    breakdown: {
      risk: { dangerous: 0, risky: 0, medium: 0, low: 0, ok: 1, unrated: 0 },
      byKind: {},
    },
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
    if (path.endsWith("/commits"))
      return Response.json([{ sha: head, commit: { message: "Change" } }]);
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
    {
      path: "guide.md",
      fingerprint,
      report: { ...file, reviewedAt, reviewedHead: head },
    },
  ];
  expect((await open()).cached).toEqual({
    pull: { ...pull, coverage, reviewedAt },
    files,
  });
  expect(summarisePull).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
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
  const refreshedFile = await fileRequest(
    api,
    cookie,
    github,
    "guide.md",
    fingerprint,
  );
  expect(refreshedFile.ok).toBe(true);
  expect(await refreshedFile.json()).toMatchObject({ overviewCurrent: true });
  expect((await open()).cached).toEqual({
    pull: { ...pull, coverage, reviewedAt },
    files,
  });
  expect(summarisePull).toHaveBeenCalledOnce();
  expect(summariseFile).toHaveBeenCalledTimes(2);
  expect((await listed()).outdatedHead).toBeUndefined();
  expect((await listed()).reviewQualifier).toBeUndefined();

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
  const shorter = await listed(cookie, undefined, "short");
  expect(shorter.reviewLevel).toBe("ok");
  expect(shorter.reviewQualifier).toBeUndefined();
  expect(shorter.outdatedHead).toBeUndefined();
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
  expect((await listed(cookie, chosen)).reviewQualifier).toBeUndefined();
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
        report: {
          ...file,
          reviewedAt,
          reviewedHead: head,
          usedModels: [chosen],
        },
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
    outdatedHead: "a".repeat(40),
    reviewLevel: "ok",
    reviewQualifier: "Previous review",
  });
  const historical = (await open()).cached;
  expect(historical).toMatchObject({
    outdatedHead: "a".repeat(40),
    pull: { ...pull, previous: true },
    files: [{ report: { previous: true, reviewedHead: "a".repeat(40) } }],
  });
  finish(pull);
  const stale = await oldReview;
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({
    code: "HODGES-REVIEW-SUPERSEDED",
    error: expect.stringContaining("PR changed"),
  });
  expect((await open()).cached).toEqual(historical);
  const fileCalls = summariseFile.mock.calls.length;
  summarisePull.mockResolvedValueOnce(pull);
  expect((await generate()).ok).toBe(true);
  expect(summariseFile).toHaveBeenCalledTimes(fileCalls);
  expect((await open()).cached).toEqual({
    pull: { ...pull, coverage: reusedCoverage, reviewedAt },
    files: [
      { ...files[0], report: { ...files[0].report, reviewedHead: head } },
    ],
  });
  head = "a".repeat(40);
  expect((await open()).cached.pull.previous).toBe(true);
  expect((await forModel()).cached.pull.previous).toBe(true);
});
