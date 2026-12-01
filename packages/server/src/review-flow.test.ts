import { once } from "node:events";
import { createServer, type IncomingMessage, request } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";
import { getRequestListener } from "@hono/node-server";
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
  summary:
    "Changes how jobs restart.\n\nInterrupted jobs can now be left unfinished.",
} as const;
const fileReport = { ...report, findings: [] };
const signal = () => new AbortController().signal;
afterEach(() => vi.restoreAllMocks());

function fixture(
  count: number,
  chars: number,
  file: AnalysisEngine["summariseFile"] = async () => fileReport,
  beforeRead?: (url: URL) => Promise<void>,
  checkDescription?: AnalysisEngine["checkDescription"],
) {
  const sessions = new Sessions();
  const cookie = sessions.create({ mode: "github", token: "fixture" });
  const session = sessions.get(cookie);
  if (!session) throw new Error("Expected fixture session");
  session.setGrant({ url: repo, auth: "github" });
  let version = 0;
  let fileCount = count;
  let changedFile = 0;
  let description: string | null = "";
  const reads: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const url = new URL(String(address));
    reads.push(url.pathname);
    await beforeRead?.(url);
    if (url.pathname === "/user") return Response.json({ id: 21 });
    if (url.pathname.endsWith("/reviews")) return Response.json([]);
    if (url.pathname.endsWith("/pulls")) return Response.json([]);
    if (url.pathname.endsWith("/files")) {
      const offset = 100 * (Number(url.searchParams.get("page") ?? 1) - 1);
      return Response.json(
        Array.from({ length: Math.min(fileCount - offset, 100) }, (_, i) => ({
          filename: `f${i + offset}.ts`,
          status: i + offset >= count ? "added" : "modified",
          patch: `+${(version && i + offset === changedFile ? "b" : "a").repeat(chars - 1)}`,
        })),
        offset + 100 < fileCount
          ? {
              headers: {
                link: `<fixture>; rel="next", <https://example.invalid/?page=${Math.ceil(fileCount / 100)}>; rel="last"`,
              },
            }
          : undefined,
      );
    }
    if (url.pathname.endsWith("/commits")) return Response.json([]);
    const sha = (version + 1).toString(16).padStart(40, "0");
    if (url.pathname.endsWith(`/git/commits/${sha}`))
      return Response.json({ sha });
    if (url.pathname.endsWith(`/commits/${sha}`))
      return Response.json({
        sha,
        commit: { message: "Change restart handling" },
        files: [{ filename: "head.ts", status: "added", patch: "+resume()" }],
      });
    if (url.pathname.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "Fixture",
        body: description,
        head: { sha },
        base: { sha: "f".repeat(40), ref: "main" },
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
      checkDescription,
    },
    { byokUrls: [] },
    sessions,
  );
  let workspaceCookie = "";
  const client = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set(
      "Cookie",
      [`session=${cookie}`, workspaceCookie].filter(Boolean).join("; "),
    );
    const result = await app.request(String(path), { ...init, headers });
    if (path === "/api/preferences") {
      const workspace = result.headers
        .getSetCookie()
        .find(
          (value) =>
            value.startsWith("workspace=") && value.includes("Path=/api;"),
        );
      if (workspace) workspaceCookie = workspace.split(";")[0];
    }
    return result;
  });
  return {
    app,
    cookie: `session=${cookie}`,
    client,
    reads,
    describe: (body: string | null) => {
      description = body;
    },
    summarisePull,
    summariseFile,
    push: (index = 0, added = 0) => {
      changedFile = index;
      fileCount += added;
      version++;
    },
  };
}

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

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

it("streams a finished file, not a failure, and restores the timeout notice with the review", async () => {
  const timeout = new DOMException("Deadline expired", "TimeoutError");
  const f = fixture(
    1,
    80,
    async (_, __, ___, model) => {
      if (model === "lead") throw timeout;
      return { ...fileReport, model };
    },
    undefined,
    async (_, __, ___, ____, model) => {
      if (model === "lead") throw timeout;
      return "Clear";
    },
  );
  f.describe("Change how interrupted jobs restart.");
  const profile = "lead,second,third";
  const panelCoverage = { used: 2, selected: 3, reason: "timeout" };
  const fileMetadata = {
    usedModels: ["second", "third"],
    reviewedAt: expect.any(Number),
    panelCoverage,
  };
  const events: ReviewProgress[] = [];
  const result = await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    profile,
    undefined,
    {},
    (event) => events.push(event),
  );
  expect(result).toMatchObject({
    reviewedAt: expect.any(Number),
    descriptionCheck: { verdict: "Clear", panelCoverage },
  });
  expect(events.filter(({ kind }) => kind === "file-error")).toHaveLength(0);
  expect(events.filter(({ kind }) => kind === "file-done")).toMatchObject([
    { file: { report: fileMetadata } },
  ]);
  expect(
    (await f.client.getPullDetails(repo, 1, profile)).cached,
  ).toMatchObject({
    files: [{ report: fileMetadata }],
    pull: {
      reviewedAt: result.reviewedAt,
      descriptionCheck: { verdict: "Clear", panelCoverage },
    },
  });
});

it.each([null, "", " \r\n\t"])(
  "skips the description check without losing the PR review when the body is %j",
  async (body) => {
    const check = vi.fn<NonNullable<AnalysisEngine["checkDescription"]>>(
      async () => "Good description",
    );
    const f = fixture(1, 80, undefined, undefined, check);
    f.describe(body);
    const events: ReviewProgress[] = [];
    const result = await f.client.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      {},
      (event) => events.push(event),
    );
    expect(result).toMatchObject(report);
    expect(result).not.toHaveProperty("descriptionCheck");
    expect(check).not.toHaveBeenCalled();
    expect(events.map(({ kind }) => kind)).not.toContain(
      "checking-description",
    );
    const details = await f.client.getPullDetails(repo, 1);
    expect(details.descriptionKey).toBeUndefined();
    expect(details.cached?.pull).toMatchObject(report);
    expect(details.cached?.pull?.descriptionCheck).toBeUndefined();
  },
);

it("resumes an interrupted description check without repeating assessments or replacing the head review", async () => {
  const logs: string[] = [];
  vi.spyOn(console, "info").mockImplementation((line) => logs.push(line));
  vi.spyOn(console, "error").mockImplementation((line) => logs.push(line));
  const check = vi
    .fn<NonNullable<AnalysisEngine["checkDescription"]>>()
    .mockRejectedValueOnce(
      new DOMException("private-interruption", "AbortError"),
    )
    .mockResolvedValue("Clear");
  const f = fixture(2, 80, undefined, undefined, check);
  f.describe("private-restart-policy");
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow();
  const {
    descriptionKey: key,
    headCommit: head,
    cached,
  } = await f.client.getPullDetails(repo, 1);
  if (!key || !head) throw Error("Expected a versioned description");
  expect(cached?.pull).toMatchObject(report);
  expect(cached?.pull?.descriptionCheck).toBeUndefined();
  await f.client.summarisePull(repo, 1, signal(), { commit: head });
  const before = (await f.client.getPullDetails(repo, 1)).cached;
  f.summariseFile.mockClear();
  f.summarisePull.mockClear();
  const resume = () =>
    f.client.summarisePull(repo, 1, signal(), undefined, undefined, undefined, {
      resumeDescription: key,
    });
  const descriptionCheck = { key, verdict: "Clear" };
  await expect(resume()).resolves.toMatchObject({
    ...before?.pull,
    descriptionCheck,
  });
  expect(check.mock.calls[1][1].changes).toMatchObject([
    { path: "f0.ts", review: { summary: fileReport.summary } },
    { path: "f1.ts", review: { summary: fileReport.summary } },
  ]);
  expect((await f.client.getPullDetails(repo, 1)).cached).toEqual({
    ...before,
    pull: { ...before?.pull, descriptionCheck },
  });
  await expect(resume()).resolves.toMatchObject({ descriptionCheck });
  f.describe("private-edited-wording");
  await expect(resume()).rejects.toThrow(/no longer matches/);
  expect(f.summariseFile).not.toHaveBeenCalled();
  expect(f.summarisePull).not.toHaveBeenCalled();
  expect(check).toHaveBeenCalledTimes(2);
  const actions = logs
    .map((line) => JSON.parse(line))
    .filter((row) => row.action === "checkDescription");
  expect(actions.map((row) => row.outcome)).toEqual([
    "started",
    "completed",
    "started",
    "completed",
    "started",
    "failed",
  ]);
  expect(logs.join(" ")).not.toContain(key);
  expect(logs.join(" ")).not.toContain("private-");
});

it("keeps the completed overview and reports an exhausted description timeout on reopen", async () => {
  const check = vi
    .fn<NonNullable<AnalysisEngine["checkDescription"]>>()
    .mockRejectedValue(
      new DOMException("private-provider-response", "TimeoutError"),
    );
  const f = fixture(1, 80, undefined, undefined, check);
  f.describe("The job resumes after an interruption.");
  const { descriptionKey: key } = await f.client.getPullDetails(repo, 1);
  const result = await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    undefined,
    {},
    () => {},
  );
  const expected = {
    ...report,
    descriptionCheck: { key, verdict: null, timedOut: true },
  };
  expect(result).toMatchObject(expected);
  expect(JSON.stringify(result)).not.toContain("private-provider-response");
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toMatchObject(
    expected,
  );
  expect(check).toHaveBeenCalledTimes(4);
  expect(f.summariseFile).toHaveBeenCalledOnce();
  expect(f.summarisePull).toHaveBeenCalledOnce();
});

it("reviews the head while the description check is pending and retains both results", async () => {
  const release = gate();
  const check = vi.fn<NonNullable<AnalysisEngine["checkDescription"]>>(
    async () => {
      await release.promise;
      return "Incorrect";
    },
  );
  const f = fixture(1, 80, undefined, undefined, check);
  const guidance = "Explain implications for existing installations.";
  await f.client.getPreferences();
  await f.client.updatePreferences({ changes: { reviewGuidance: guidance } });
  const prefix = `Interrupted jobs now always finish. ${"Deployment notes. ".repeat(200)}`;
  f.describe(`${prefix}No known exceptions.`);
  const details = await f.client.getPullDetails(repo, 1);
  const events: ReviewProgress[] = [];
  const result = f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    undefined,
    {},
    (e) => events.push(e),
  );
  try {
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({
        kind: "checking-description",
        key: details.descriptionKey,
        headCommit: details.headCommit,
        report,
      }),
    );
    expect(check).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        title: "Fixture",
        description: expect.stringContaining(
          "Interrupted jobs now always finish.",
        ),
        changes: [expect.objectContaining({ path: "f0.ts" })],
      }),
      report.summary,
      expect.any(AbortSignal),
      undefined,
      guidance,
    );
    expect(f.summarisePull.mock.lastCall?.at(-1)).toBe(guidance);
    expect(f.summariseFile.mock.lastCall?.at(-1)).toBe(guidance);
    if (!details.headCommit) throw Error("Expected a head commit");
    await expect(
      f.client.summarisePull(repo, 1, signal(), { commit: details.headCommit }),
    ).resolves.toMatchObject({ revision: details.headCommit });
    expect(
      (await f.client.getPullDetails(repo, 1)).cached?.pull?.descriptionCheck,
    ).toBeUndefined();
  } finally {
    release.resolve();
  }
  const descriptionCheck = {
    key: details.descriptionKey,
    verdict: "Incorrect",
  };
  await expect(result).resolves.toMatchObject({ ...report, descriptionCheck });
  expect((await f.client.getPullDetails(repo, 1)).cached).toMatchObject({
    pull: { descriptionCheck },
    commits: [{ id: details.headCommit, report }],
  });
  f.describe(`${prefix}Interrupted jobs can now be left unfinished.`);
  const edited = await f.client.getPullDetails(repo, 1);
  expect(edited.descriptionKey).not.toBe(details.descriptionKey);
  expect(edited.cached?.pull?.previous).toBe(true);
});

it.each(["description", "head"])(
  "does not save a verdict when the %s changes during the check",
  async (change) => {
    const f = fixture(1, 80, undefined, undefined, async () => {
      if (change === "description") f.describe("Edited during the check.");
      else f.push();
      return "Good description";
    });
    f.describe("Change how interrupted jobs restart.");
    await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow(
      "PR changed",
    );
    expect(
      (await f.client.getPullDetails(repo, 1)).cached?.pull?.descriptionCheck,
    ).toBeUndefined();
  },
);

it("sends smaller, decodable repository JSON over HTTP without delaying the first review event", async () => {
  const fetchHttp = globalThis.fetch;
  const resume = gate();
  const f = fixture(40, 6000, async () => {
    await resume.promise;
    return fileReport;
  });
  const server = createServer(
    getRequestListener(f.app.fetch, { overrideGlobalObjects: false }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const query = new URLSearchParams({ url: repo, pull: "1" });
  async function wire(path: string, method = "GET") {
    const req = request(origin + path, {
      method,
      headers: { Cookie: f.cookie, "Accept-Encoding": "gzip" },
    });
    const incoming = once(req, "response");
    req.end();
    const [res] = (await incoming) as [IncomingMessage];
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["content-encoding"]).toBe("gzip");
    expect(res.headers.vary).toContain("Accept-Encoding");
    if (method === "POST")
      expect(res.headers.vary?.split(", ")).toContain("Accept");
    const encoded = await buffer(res);
    const decoded = gunzipSync(encoded);
    expect(encoded.length).toBeLessThan(decoded.length);
    return JSON.parse(decoded.toString());
  }
  let streamEncoding: string | null | undefined;
  const browser = new HttpApiClient(async (path, init) => {
    const headers = new Headers(init?.headers);
    headers.set("Cookie", f.cookie);
    const response = await fetchHttp(origin + path, { ...init, headers });
    if (headers.get("Accept") === "text/event-stream")
      streamEncoding = response.headers.get("Content-Encoding");
    return response;
  });
  try {
    const detail = await wire(`/api/repositories?${query}`);
    expect(detail.files.items).toHaveLength(40);
    const change = await wire(`/api/repositories?${query}&file=f0.ts`);
    expect(await browser.getFileChange(repo, 1, "f0.ts", signal())).toEqual(
      change,
    );
    const events: ReviewProgress[] = [];
    const review = browser.summarisePull(
      repo,
      1,
      signal(),
      undefined,
      undefined,
      undefined,
      {},
      (e) => events.push(e),
    );
    try {
      await vi.waitFor(() => expect(events[0]?.kind).toBe("files-listed"));
      expect(streamEncoding).toBeNull();
      expect(f.summarisePull).not.toHaveBeenCalled();
    } finally {
      resume.resolve();
      await review;
    }
    const summary = await wire(`/api/repositories/summary?${query}`, "POST");
    expect(summary.coverage.reviewed).toBe(40);
    expect(summary.fileReviews).toHaveLength(40);
  } finally {
    resume.resolve();
    await server[Symbol.asyncDispose]();
  }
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
  const opening = f.client.getPullDetails(repo, 1);
  try {
    await vi.waitFor(() => expect(pages).toEqual([1, 2, 3, 4]));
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
      file: expect.objectContaining({
        report: { ...fileReport, reviewedAt: expect.any(Number) },
      }),
    }),
  );
  expect(result.coverage?.reviewed).toBe(20);
  expect(events.filter((e) => e.kind === "file-done")).toHaveLength(20);
  expect(events.at(-1)?.kind).toBe("synthesis");
  expect(
    f.reads.filter((p) => p !== "/user" && !p.endsWith("/reviews")),
  ).toHaveLength(5);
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
  expect(f.reads).toHaveLength(4);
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

it("runs queue reviews with bounded parallelism and regenerates only the final synthesis on a warm large PR", async () => {
  let active = 0,
    peak = 0;
  const f = fixture(20, 24_000, async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return fileReport;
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
  expect(f.summarisePull).toHaveBeenCalledOnce();
  expect(f.summarisePull.mock.calls[0][1].coverage.digest).toBeDefined();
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

it.each([300, 1500])(
  "reviews all %i files individually plus one bounded final assessment on a cold PR",
  async (count) => {
    const f = fixture(count, 80);
    const result = await f.client.summarisePull(repo, 1, signal());
    expect(f.summariseFile).toHaveBeenCalledTimes(count);
    expect(f.summarisePull).toHaveBeenCalledOnce();
    const evidence = f.summarisePull.mock.calls[0][1];
    expect(evidence.coverage.digest?.omittedFileDetails).toBe(
      count - evidence.changes.length,
    );
    expect(result.coverage).toMatchObject({ reviewed: count, listed: count });
    expect.assert(!("findings" in result));
    expect(result.fileReviews).toHaveLength(count);
    const included = new Set(evidence.changes.map((row) => row.path));
    const omitted = result.fileReviews?.find((row) => !included.has(row.path));
    expect(omitted?.report).toEqual({
      ...fileReport,
      reviewedAt: expect.any(Number),
    });
  },
);

it("uses newly available slots for pending files without waiting for the first file to finish", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = fixture(5, 80, async () => {
    await gate;
    return fileReport;
  });
  await f.client.setReviewConcurrency(1);
  const reviewing = f.client.summarisePull(repo, 1, signal());
  try {
    await vi.waitFor(() => expect(f.summariseFile).toHaveBeenCalledTimes(1));
    await f.client.setReviewConcurrency(3);
    await vi.waitFor(() => expect(f.summariseFile).toHaveBeenCalledTimes(3));
  } finally {
    release();
    await reviewing;
  }
  expect(f.summariseFile).toHaveBeenCalledTimes(5);
  expect((await reviewing).coverage?.reviewed).toBe(5);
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
    return fileReport;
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
    throw new ReviewFormatError("Return only summary, scores and findings.");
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
  expect(f.summarisePull).not.toHaveBeenCalled();
});

it("keeps reviewing after an exhausted file-format retry and reuses only successes on a later review", async () => {
  let fail = true;
  const f = fixture(4, 24_000, async (_, change) => {
    if (fail && change.path === "f1.ts")
      throw new ReviewFormatError("Private correction.");
    return fileReport;
  });
  const events: ReviewProgress[] = [];
  const result = await f.client.summarisePull(
    repo,
    1,
    signal(),
    undefined,
    undefined,
    "medium",
    { concurrency: 1 },
    (event) => events.push(event),
  );
  expect(events.filter((e) => e.kind === "file-error")).toEqual([
    expect.objectContaining({
      path: "f1.ts",
      message: expect.not.stringContaining("Private correction"),
    }),
  ]);
  expect(events.filter((e) => e.kind === "file-done")).toHaveLength(3);
  expect(f.summariseFile).toHaveBeenCalledTimes(4);
  expect(result.coverage).toMatchObject({
    listed: 4,
    reviewed: 3,
    failedReviews: 1,
    digest: { bySeverity: { risky: 3, failed: 1 } },
  });
  expect(f.summarisePull.mock.calls[0][1].changes).toContainEqual({
    path: "f1.ts",
    status: "modified",
    severity: "failed",
  });
  fail = false;
  const retried = await f.client.summarisePull(repo, 1, signal());
  expect(retried.coverage?.reviewed).toBe(4);
  expect(retried.coverage?.failedReviews).toBeUndefined();
  expect(f.summariseFile.mock.calls.map(([, change]) => change.path)).toEqual([
    "f0.ts",
    "f1.ts",
    "f2.ts",
    "f3.ts",
    "f1.ts",
  ]);
  expect(f.summarisePull).toHaveBeenCalledTimes(2);
});

it("does not publish a rating based only on failed and unrated file assessments", async () => {
  const f = fixture(2, 80, async (_, change) => {
    if (change.path === "f0.ts") throw new ReviewFormatError("Malformed.");
    return { ...fileReport, scores: fixtureScores(null), level: "unrated" };
  });
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow(
    "model returned a review",
  );
  expect(f.summarisePull).not.toHaveBeenCalled();
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeUndefined();
});

it("keeps the session's saved limit when the review request omits it", async () => {
  let active = 0;
  let peak = 0;
  const f = fixture(8, 80, async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    return fileReport;
  });
  await f.client.setReviewConcurrency(8);
  const result = await f.client.summarisePull(repo, 1, signal());
  expect(result.coverage?.reviewed).toBe(8);
  expect(peak).toBe(8);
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

it("rejects a late edit to a long description during a review", async () => {
  const prefix = "a".repeat(3200);
  const f = fixture(1, 80, async () => {
    f.describe(`${prefix}new intent`);
    return fileReport;
  });
  f.describe(`${prefix}old intent`);
  await expect(f.client.summarisePull(repo, 1, signal())).rejects.toThrow(
    "PR changed",
  );
  expect((await f.client.getPullDetails(repo, 1)).cached?.pull).toBeUndefined();
});
