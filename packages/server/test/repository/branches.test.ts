import {
  RepositoryAccessError,
  StaleFileDiffError,
} from "@workspace/core/repositories";
import { ReviewCache } from "@workspace/core/review-cache";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { expect, it, onTestFinished, vi } from "vitest";
import { captureActivity } from "../../../core/test/fixtures/capture-activity";
import { loggedWebClient, webActivity } from "../../../web/src/api/activity";
import { HttpApiClient } from "../../../web/src/api/http";
import { createApp } from "../../src/app/app";
import { serverActivity } from "../../src/observability/activity";
import { Sessions } from "../../src/sessions/sessions";
import { fileReport, report } from "../fixtures/review-flow";

const url = "https://github.com/private-org/private-repo";
const branch = "feature/private-branch";
const base = "a".repeat(40),
  head = "b".repeat(40);

function fixture(includeRelease = false) {
  const sessions = new Sessions();
  onTestFinished(() => sessions.close());
  const credentials = { mode: "github", token: "private-token" } as const;
  const cookie = sessions.create(credentials, undefined, [
    { url, auth: "github" },
  ]);
  const session = sessions.get(cookie);
  expect.assert(session);
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  // Give this signed-in session the SQLite scope supplied by a persisted host.
  Object.assign(session, { reviews: new ReviewCache(db.scope(cookie)) });
  const summariseFile = vi.fn(async () => fileReport);
  const draftPull = vi.fn(async () => ({
    title: "Update private-title",
    bullets: ["Restore private-content."],
  }));
  const api = createApp(
    {
      listReviewModels: vi.fn(),
      testConnection: vi.fn(),
      summariseFile,
      draftPull,
      summarisePull: async () => report,
      answerReview: async (_credentials, _input, _signal, _model, onText) => {
        onText?.("Private answer.");
        return "Private answer.";
      },
    },
    { byokUrls: [] },
    sessions,
  );
  const client = (sessionId: string = cookie, workspaceCookie = "") =>
    loggedWebClient(
      new HttpApiClient(async (path, init) => {
        const headers = new Headers(init?.headers);
        headers.set("Cookie", `session=${sessionId}; ${workspaceCookie}`);
        return api.request(String(path), {
          ...init,
          headers,
        });
      }),
    );
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const target = new URL(String(input));
      const path = target.pathname;
      if (path.endsWith("/branches") && target.searchParams.get("page") === "2")
        return Response.json([
          { name: branch },
          { name: "main" },
          ...(includeRelease ? [{ name: "release" }] : []),
        ]);
      if (path.endsWith("/pulls")) return Response.json([]);
      if (path.endsWith("/private-repo"))
        return Response.json({
          full_name: "private-org/private-repo",
          default_branch: "main",
        });
      for (const [name, sha] of [
        [branch, head],
        ["main", base],
        ["release", base],
      ])
        if (path.endsWith(`/git/ref/heads/${name}`))
          return Response.json({
            ref: `refs/heads/${name}`,
            object: { type: "commit", sha },
          });
      if (path.endsWith(`/compare/${base}...${head}`))
        return Response.json({
          base_commit: { sha: base },
          merge_base_commit: { sha: base },
          total_commits: 1,
          commits: [{ sha: head, commit: { message: "private-message" } }],
          files: [
            {
              filename: "private-file.ts",
              status: "added",
              patch: "@@ -0,0 +1 @@\n+privateData()",
            },
          ],
        });
      throw new Error("Unexpected provider URL");
    });
  onTestFinished(() => provider.mockRestore());
  return {
    api,
    client,
    sessions,
    session,
    cookie,
    credentials,
    summariseFile,
    draftPull,
    provider,
  };
}

it("drafts both fields from the saved overview without rerunning the review or logging the draft", async () => {
  const host = fixture();
  const api = host.client();
  const signal = new AbortController().signal;
  const { revision } = await api.getBranchComparison(url, branch, signal);
  const model = "private-model,second";
  const { overview } = await api.reviewBranch(
    url,
    branch,
    revision,
    signal,
    model,
  );
  host.summariseFile.mockClear();
  const web = captureActivity(webActivity);
  const logs = captureActivity(serverActivity);
  await expect(
    api.generatePullDraft(url, branch, revision, signal, model),
  ).resolves.toEqual({
    title: "Update private-title",
    bullets: ["Restore private-content."],
  });
  expect(host.draftPull).toHaveBeenCalledWith(
    host.credentials,
    overview.summary,
    expect.any(AbortSignal),
    "private-model",
  );
  expect(host.summariseFile).not.toHaveBeenCalled();
  expect(host.session.activeReviews).toBe(0);
  for (const records of [logs, web]) {
    expect(records).toContainEqual(
      expect.objectContaining({
        action: "generatePullDraft",
        outcome: "completed",
      }),
    );
    expect(JSON.stringify(records)).not.toMatch(/private-|a{40}|b{40}/);
  }
});

it("streams only this file's model calls as they wait, run and finish", async () => {
  const { client, session, summariseFile } = fixture();
  const api = client();
  const signal = new AbortController().signal;
  const { revision } = await api.getBranchComparison(url, branch, signal);
  session.slots.setLimit(1);
  let release!: () => void;
  const busy = session.slots.run(
    signal,
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const progress = vi.fn();
  const pending = api.reviewBranchFile(
    url,
    branch,
    revision,
    "private-file.ts",
    signal,
    undefined,
    undefined,
    progress,
  );
  try {
    await vi.waitFor(() =>
      expect(progress).toHaveBeenCalledExactlyOnceWith({
        kind: "model-calls",
        running: 0,
        queued: 1,
        revision,
      }),
    );
    expect(summariseFile).not.toHaveBeenCalled();
  } finally {
    release();
    await busy;
  }
  await expect(pending).resolves.toMatchObject({ path: "private-file.ts" });
  expect(progress.mock.calls.map(([event]) => event)).toEqual([
    { kind: "model-calls", running: 0, queued: 1, revision },
    { kind: "model-calls", running: 1, queued: 0, revision },
    { kind: "model-calls", running: 0, queued: 0, revision },
  ]);
});

it("seeds the provider target on connection and uses the signed workspace target for listings, reviews and chats", async () => {
  const host = fixture(true);
  host.session.forget(url);
  const cookie = (await host.api.request("/api/preferences")).headers
    .get("Set-Cookie")
    ?.split(";")[0];
  expect.assert(cookie);
  const api = host.client(host.cookie, cookie);
  const grant = { url, auth: "github" } as const;
  const signal = new AbortController().signal;
  await api.connectRepository(grant);
  expect(
    (await api.getPreferences())?.repositoryPreferences[url]?.defaultBranch,
  ).toBe("main");
  const original = await api.getBranchComparison(url, branch, signal);
  await api.updatePreferences({
    changes: { repositoryPreference: { url, defaultBranch: "release" } },
  });
  host.provider.mockClear();
  await api.connectRepository(grant);
  expect(
    host.provider.mock.calls.map(([url]) => new URL(String(url)).pathname),
  ).toEqual(["/repos/private-org/private-repo/pulls"]);
  expect(await api.listBranches(url, 2, signal)).toMatchObject({
    defaultBranch: "release",
    branches: [branch, "main"],
  });
  await expect(api.getBranchHead(url, "release", signal)).rejects.toThrow(
    "default branch",
  );
  await expect(api.getBranchTarget(url, signal)).resolves.toEqual({
    name: "release",
    head: base,
  });
  const current = await api.getBranchComparison(url, branch, signal);
  expect(current).toMatchObject({ defaultBranch: "release", head, base });
  expect(current.revision).not.toBe(original.revision);
  await expect(
    api.reviewBranch(url, branch, original.revision, signal),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  const review = await api.reviewBranch(url, branch, current.revision, signal);
  const id = review.files[0].report.chatId;
  expect.assert(id);
  const ask = {
    action: "ask",
    question: "Why?",
    expectedTurns: 0,
    id,
  } as const;
  await expect(api.reviewChat(url, branch, ask)).resolves.toMatchObject({
    thread: { id },
  });
  await api.updatePreferences({
    changes: { repositoryPreference: { url, defaultBranch: "main" } },
  });
  await expect(
    api.reviewChat(url, branch, { ...ask, expectedTurns: 1 }),
  ).rejects.toThrow("read-only");
  await expect(
    api.reviewChat(url, branch, { action: "read", id }),
  ).resolves.toMatchObject({ thread: { id } });
});

it("checks one authorized ref without reading diffs, and never logs the branch or commit", async () => {
  const host = fixture();
  const web = captureActivity(webActivity),
    logs = captureActivity(serverActivity);
  const signal = new AbortController().signal;
  await expect(
    host.client("missing").getBranchHead(url, branch, signal),
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    host
      .client(host.sessions.create(host.credentials))
      .getBranchHead(url, branch, signal),
  ).rejects.toMatchObject({ status: 403 });
  const read = host.client().getBranchHead;
  await expect(read(url, "../private-branch", signal)).rejects.toMatchObject({
    status: 400,
  });
  expect(host.provider).not.toHaveBeenCalled();
  await expect(read(url, branch, signal)).resolves.toEqual({
    head,
    mayRestore: false,
  });
  expect(host.provider).toHaveBeenCalledOnce();
  expect(host.summariseFile).not.toHaveBeenCalled();
  await host.client().getBranchComparison(url, branch, signal);
  await expect(read(url, branch, signal)).resolves.toEqual({
    head,
    mayRestore: true,
  });
  for (const records of [logs, web]) {
    expect(records).toContainEqual(
      expect.objectContaining({
        action: "getBranchHead",
        outcome: "completed",
      }),
    );
    expect(JSON.stringify(records)).not.toMatch(/private-|b{40}/);
  }
});

it("keeps a GitHub branch permission denial actionable across the host boundary", async () => {
  const host = fixture();
  host.provider.mockResolvedValue(new Response(null, { status: 403 }));
  const read = host
    .client()
    .getBranchHead(url, branch, new AbortController().signal);
  await expect(read).rejects.toBeInstanceOf(RepositoryAccessError);
  await expect(read).rejects.toMatchObject({
    status: 403,
    message: expect.stringContaining("Contents: Read-only"),
  });
});

it("streams a branch conversation through the signed host without accepting ambiguous identities or sharing transcripts", async () => {
  const host = fixture();
  const api = host.client(),
    signal = new AbortController().signal;
  const { revision } = await api.getBranchComparison(url, branch, signal);
  const review = await api.reviewBranch(url, branch, revision, signal);
  const id = review.files[0].report.chatId;
  expect.assert(id);
  const onText = vi.fn();
  const logs = captureActivity(serverActivity);
  const result = await api.reviewChat(
    url,
    branch,
    { action: "ask", id, question: "Private question?", expectedTurns: 0 },
    onText,
  );
  expect(onText).toHaveBeenCalledWith("Private answer.");
  expect(result.thread?.turns).toEqual([
    { question: "Private question?", answer: "Private answer." },
  ]);
  const read = { action: "read", id } as const;
  expect(await api.reviewChat(url, branch, read)).toEqual(result);
  const other = host.client(
    host.sessions.create(host.credentials, undefined, [
      { url, auth: "github" },
    ]),
  );
  await expect(other.reviewChat(url, branch, read)).rejects.toThrow(
    "no longer available",
  );
  const invalid = await host.api.request(
    `/api/repositories/chat?${new URLSearchParams({ url, branch, pull: "1" })}`,
    {
      method: "POST",
      headers: {
        Cookie: `session=${host.cookie}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(read),
    },
  );
  expect(invalid.status).toBe(400);
  expect(logs).toContainEqual(
    expect.objectContaining({ action: "reviewChat", outcome: "completed" }),
  );
  expect(JSON.stringify(logs)).not.toMatch(
    /private-|privateData|Private answer|Private question/,
  );
});

it("round-trips Azure's opaque branch cursor through the hosted client without following provider URLs", async () => {
  const host = fixture();
  const repo = "https://dev.azure.com/org/proj/_git/repo";
  const sessionId = host.sessions.create(host.credentials, undefined, [
    { url: repo, auth: "token", token: "private-repo-token" },
  ]);
  const cursor = "0/private+%=&";
  host.provider.mockImplementation(async (input) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://dev.azure.com");
    if (url.pathname.endsWith("/repositories/repo"))
      return Response.json({ defaultBranch: "refs/heads/main" });
    expect(url.pathname).toBe("/org/proj/_apis/git/repositories/repo/refs");
    expect(url.searchParams.get("filter")).toBe("heads/");
    const next = url.searchParams.get("continuationToken");
    if (next !== null) expect(next).toBe(cursor);
    return Response.json(
      { value: [{ name: `refs/heads/${next ? branch : "main"}` }] },
      { headers: next ? {} : { "x-ms-continuationtoken": cursor } },
    );
  });
  const api = host.client(sessionId);
  const signal = new AbortController().signal;
  const page = await api.listBranches(repo, 1, signal);
  expect.assert(page.cursor);
  await expect(api.listBranches(repo, page.cursor, signal)).resolves.toEqual({
    branches: [branch],
    defaultBranch: "main",
    more: false,
  });
});

it("uses the session grant for all branch operations, preserves stale errors and logs no branch evidence", async () => {
  const host = fixture();
  const web = captureActivity(webActivity),
    logs = captureActivity(serverActivity);
  const signal = new AbortController().signal;
  await expect(
    host.client("missing").listBranches(url, 2, signal),
  ).rejects.toMatchObject({ status: 401 });
  await expect(
    host
      .client(host.sessions.create(host.credentials))
      .getBranchComparison(url, branch, signal),
  ).rejects.toMatchObject({ status: 403 });
  expect(host.provider).not.toHaveBeenCalled();
  const api = host.client();
  expect(await api.listBranches(url, 2, signal)).toMatchObject({
    branches: [branch],
  });
  const comparison = await api.getBranchComparison(url, branch, signal);
  expect(comparison.files.items[0].path).toBe("private-file.ts");
  const { revision } = comparison;
  const progress = vi.fn();
  await expect(
    api.reviewBranch(
      url,
      branch,
      "f".repeat(64),
      signal,
      undefined,
      undefined,
      undefined,
      progress,
    ),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
  expect(progress).not.toHaveBeenCalled();
  const review = `/api/repositories/branches/review?${new URLSearchParams({ url, branch, revision })}`;
  for (const endpoint of [
    review,
    review.replace("/review?", "/review-file?"),
    review.replace("/review?", "/draft?"),
  ])
    expect(
      (
        await host.api.request(endpoint, {
          method: "POST",
          headers: { Cookie: `session=${host.cookie}` },
          body: JSON.stringify({ patch: "+fake" }),
        })
      ).status,
    ).toBe(413);
  expect(
    (
      await host.api.request(`${review}&overviewOnly=private-spoof`, {
        method: "POST",
        headers: { Cookie: `session=${host.cookie}` },
      })
    ).status,
  ).toBe(400);
  expect(host.summariseFile).not.toHaveBeenCalled();
  const result = await api.reviewBranch(
    url,
    branch,
    revision,
    signal,
    "private-model",
    "short",
    undefined,
    progress,
  );
  expect(result.files.map(({ path }) => path)).toEqual(["private-file.ts"]);
  expect(host.summariseFile).toHaveBeenCalledWith(
    host.credentials,
    expect.objectContaining({ path: "private-file.ts" }),
    expect.any(AbortSignal),
    "private-model",
    "short",
    undefined,
  );
  expect(progress.mock.calls.map(([event]) => event.kind)).toContain(
    "file-done",
  );
  expect(
    progress.mock.calls.every(([event]) => event.revision === revision),
  ).toBe(true);
  const restored = await api.getBranchComparison(
    url,
    branch,
    signal,
    "private-model",
    "short",
  );
  expect(restored.cached).toMatchObject({
    files: [{ path: "private-file.ts" }],
    overview: result.overview,
  });
  const rewrite = await api.reviewBranch(
    url,
    branch,
    revision,
    signal,
    "private-model",
    "short",
    { overviewOnly: true },
    progress,
  );
  expect(rewrite.revision).toBe(revision);
  expect(host.summariseFile).toHaveBeenCalledTimes(1);
  await expect(
    api.reviewBranchFile(url, branch, revision, "private-unknown.ts", signal),
  ).rejects.toThrow();
  await expect(
    api.reviewBranchFile(
      url,
      branch,
      revision,
      "private-file.ts",
      signal,
      "private-model",
      "short",
    ),
  ).resolves.toMatchObject({
    path: "private-file.ts",
    fingerprint: expect.any(String),
    report: { findings: [] },
  });
  const other = host.client(
    host.sessions.create(host.credentials, undefined, [
      { url, auth: "github" },
    ]),
  );
  expect(
    (
      await other.getBranchComparison(
        url,
        branch,
        signal,
        "private-model",
        "short",
      )
    ).cached,
  ).toBeUndefined();
  const runs = logs.filter(
    (r) => r.action === "reviewExecution" && r.outcome === "completed",
  );
  expect(runs.map((r) => r.context?.reviewScope)).toEqual([
    "branch",
    "branch-overview-only",
    "branch-file",
  ]);
  expect(
    runs.map((r) => [r.metrics?.filesReviewed, r.metrics?.fileCacheHits]),
  ).toEqual([
    [1, 0],
    [1, 1],
    [1, 0],
  ]);
  expect(logs).toContainEqual(
    expect.objectContaining({
      action: "readReviewSnapshot",
      outcome: "completed",
    }),
  );
  for (const records of [logs, web]) {
    expect(
      records
        .filter(
          (r) =>
            r.outcome === "completed" &&
            r.action !== "reviewExecution" &&
            r.action !== "readReviewSnapshot",
        )
        .map((r) => r.action),
    ).toEqual([
      "listBranches",
      "getBranchComparison",
      "reviewBranch",
      "getBranchComparison",
      "reviewBranchOverview",
      "reviewBranchFile",
      "getBranchComparison",
    ]);
    expect(JSON.stringify(records)).not.toMatch(
      /private-|privateData|a{40}|b{40}/,
    );
    expect(JSON.stringify(records)).not.toContain(revision);
  }
});

it("reserves shared review capacity, lets reads continue, and releases a cancelled branch review", async () => {
  const { client, session, summariseFile } = fixture();
  const api = client(),
    controller = new AbortController();
  const { revision } = await api.getBranchComparison(
    url,
    branch,
    controller.signal,
  );
  session.testingConnection = true;
  await expect(
    api.reviewBranch(url, branch, revision, controller.signal),
  ).rejects.toMatchObject({ status: 409 });
  session.testingConnection = false;
  let release!: () => void;
  summariseFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve(fileReport);
      }),
  );
  const records = captureActivity(serverActivity);
  const progress = vi.fn();
  const pending = api.reviewBranch(
    url,
    branch,
    revision,
    controller.signal,
    undefined,
    undefined,
    undefined,
    progress,
  );
  const rejected = expect(pending).rejects.toMatchObject({
    name: "AbortError",
  });
  try {
    await vi.waitFor(() => expect(summariseFile).toHaveBeenCalledOnce());
    await vi.waitFor(() =>
      expect(
        progress.mock.calls.some(([event]) => event.kind === "file-start"),
      ).toBe(true),
    );
    expect(
      records.filter((r) => r.action === "reviewBranch").map((r) => r.outcome),
    ).toEqual(["started"]);
    expect(session.activeReviews).toBe(1);
    await expect(
      api.listBranches(url, 2, controller.signal),
    ).resolves.toMatchObject({ branches: [branch] });
  } finally {
    controller.abort();
    release?.();
  }
  await rejected;
  expect(session.activeReviews).toBe(0);
  expect(
    records.filter((r) => r.action === "reviewBranch").map((r) => r.outcome),
  ).toEqual(["started", "cancelled"]);
  expect(records).toContainEqual(
    expect.objectContaining({
      action: "reviewExecution",
      outcome: "cancelled",
      context: expect.objectContaining({ reviewScope: "branch" }),
      metrics: expect.objectContaining({ totalMs: expect.any(Number) }),
    }),
  );
  expect(JSON.stringify(records)).not.toMatch(
    /private-|privateData|a{40}|b{40}/,
  );
});
