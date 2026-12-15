import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { activityLog } from "@workspace/core/activity-log";
import {
  type AnalysisEngine,
  type ReviewChatResult,
  type ReviewedPullDetails,
  reviewConcurrency,
} from "@workspace/core/contracts";
import { SessionReviewSlots } from "@workspace/core/review-scheduler";
import { SqliteStore } from "@workspace/core/sqlite-store";
import { expect, it, onTestFinished, vi } from "vitest";
import { fixtureScores } from "../../../core/test/fixtures/risk-scores";
import { channels } from "../../src/ipc/channels";
import type {
  DesktopRequests,
  RegisterRepositoryHandler,
} from "../../src/ipc/requests";
import { registerRepositoryHandlers } from "../../src/repository/handlers";
import { createRepositorySession } from "../../src/repository/session";

it("checks a GitLab token from the vault only within its top-level group before saving new access", async () => {
  const credentials = { mode: "github", token: "fixture" } as const;
  const source = {
    url: "https://gitlab.com/team/one/project",
    auth: "token",
    token: "private-vault-token",
  } as const;
  const saveRepository = vi.fn();
  const host = createRepositorySession({
    profile: async () => ({ credentials, repositories: [source] }),
    read: async () => credentials,
    saveRepository,
    removeRepository: vi.fn(),
  });
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json([]));
  onTestFinished(() => provider.mockRestore());
  const input = {
    url: "https://gitlab.com/team/two/new",
    auth: "token",
    tokenFrom: source.url,
    expectedAccess: "disconnected",
  };
  await expect(
    host.connect({ ...input, url: "https://gitlab.com/other/one/new" }),
  ).rejects.toThrow(/owner/);
  expect(provider).not.toHaveBeenCalled();
  provider.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(host.connect(input)).rejects.toThrow(/403/);
  expect(saveRepository).not.toHaveBeenCalled();
  await expect(host.connect(input)).resolves.toBe(input.url);
  expect(saveRepository).toHaveBeenCalledExactlyOnceWith({
    ...source,
    url: input.url,
  });
});

it("sends the live description before a desktop listing and aborts only that display request", async () => {
  const url = "https://github.com/private-org/private-project";
  const credentials = { mode: "github", token: "fixture" } as const;
  const grant = { url, auth: "github" } as const;
  const background = new AbortController();
  const requests: DesktopRequests = {
    activeReviews: new Map([[randomUUID(), background]]),
  };
  const handlers = new Map<string, Parameters<RegisterRepositoryHandler>[2]>();
  registerRepositoryHandlers(
    (channel, _, handle) => handlers.set(channel, handle),
    {
      profile: async () => ({ credentials, repositories: [grant] }),
      read: async () => credentials,
      saveRepository: vi.fn(),
      removeRepository: vi.fn(),
    },
    {
      summarisePull: vi.fn(),
      summariseFile: vi.fn(),
      listReviewModels: vi.fn(),
    },
    requests,
  );
  const shown = vi.fn();
  const id = randomUUID();
  const wording = { title: "Live title", description: "Live description" };
  let listing: AbortSignal | undefined;
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/pulls/7"))
        return Response.json({
          number: 7,
          title: wording.title,
          body: wording.description,
        });
      if (path.endsWith("/commits")) return Response.json([]);
      if (path.endsWith("/files") && init?.signal) {
        listing = init.signal;
        return new Promise<Response>((_, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(init.signal?.reason),
            { once: true },
          );
        });
      }
      throw new Error("Unexpected provider read");
    });
  onTestFinished(() => provider.mockRestore());
  const details = handlers.get(channels.getPullDetails);
  expect.assert(details);
  const read = details({ url, number: 7, stream: true, id }, shown);
  const rejected = expect(read).rejects.toMatchObject({ name: "AbortError" });
  await vi.waitFor(() => expect(listing).toBeDefined());
  expect(shown).toHaveBeenCalledExactlyOnceWith(id, wording);
  requests.displayReads?.get(id)?.abort();
  await rejected;
  expect(listing?.aborted).toBe(true);
  expect(requests.displayReads?.size).toBe(0);
  expect(background.signal.aborted).toBe(false);
});

it("restores desktop reviews across restarts and identifies previous results after the head changes", async () => {
  const directory = mkdtempSync(join(process.cwd(), ".hodges-desktop-test-"));
  const path = join(directory, "hodges.sqlite");
  let db = new SqliteStore(path);
  const url = "https://github.com/example/repo";
  const grant = { url, auth: "github" } as const;
  const credentials = { mode: "github", token: "fixture" } as const;
  const report = {
    level: "low",
    scores: fixtureScores(1),
    summary: "Renames a function.\n\nThe callers use the new name.",
  } as const;
  const engine = {
    listReviewModels: vi.fn(),
    summariseFile: vi.fn(async () => ({ ...report, findings: [] })),
    summarisePull: vi.fn(async () => report),
  };
  let revoked = false;
  let contents = true;
  let sha = "a".repeat(40);
  const files = [{ filename: "a.ts", status: "modified", patch: "+newName()" }];
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const { pathname } = new URL(String(input));
      if (revoked) return new Response(null, { status: 401 });
      if (pathname.endsWith("/commits"))
        return Response.json([{ sha, commit: { message: "Rename" } }]);
      if (pathname.endsWith(`/git/commits/${sha}`))
        return contents
          ? Response.json({ sha })
          : new Response(null, { status: 403 });
      if (pathname.endsWith(`/commits/${sha}`))
        return Response.json({ sha, commit: { message: "Rename" }, files });
      if (pathname.endsWith("/files")) return Response.json(files);
      if (pathname.endsWith("/pulls/1"))
        return Response.json({
          number: 1,
          state: "open",
          title: "Rename",
          body: "",
          base: { sha: "c".repeat(40) },
          head: { sha },
        });
      throw new Error("Unexpected provider read");
    });
  onTestFinished(() => {
    provider.mockRestore();
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const answerReview = vi.fn(async () => "Only its name changed.");
  const titleConversation = vi.fn<AnalysisEngine["titleConversation"]>();
  const record = vi.fn();
  function host(withChat = false) {
    const handlers = new Map<
      string,
      Parameters<RegisterRepositoryHandler>[2]
    >();
    registerRepositoryHandlers(
      (channel, _, fn) => handlers.set(channel, fn),
      {
        read: async () => credentials,
        profile: async () => ({ credentials, repositories: [grant] }),
        removeRepository: vi.fn(),
        saveRepository: vi.fn(),
      },
      withChat ? { ...engine, answerReview, titleConversation } : engine,
      { activeReviews: new Map() },
      db.scope("desktop"),
      db.scope("desktop-preferences"),
      activityLog("desktop", record),
    );
    return (channel: string, input: unknown) => {
      const handler = handlers.get(channel);
      expect.assert(handler);
      return handler(input, vi.fn());
    };
  }
  const pr = { url, number: 1, id: randomUUID() };
  const first = host();
  const guidance = {
    general: "Explain changes for existing callers.",
    repository: "Explain private-client compatibility.",
  };
  const preference = {
    changes: {
      repository: { action: "add", url },
      autoSummarise: false,
      reviewGuidance: guidance.general,
      repositoryPreference: { url, reviewGuidance: guidance.repository },
      models: { github: "desktop-model" },
    },
  };
  await first(channels.updatePreferences, preference);
  await first(channels.summarisePull, { ...pr, id: randomUUID() });
  expect(record).toHaveBeenCalledWith(
    expect.objectContaining({
      source: "desktop",
      action: "reviewExecution",
      outcome: "completed",
      metrics: expect.objectContaining({
        fileAssessments: 1,
        totalMs: expect.any(Number),
      }),
    }),
  );
  expect(JSON.stringify(record.mock.calls)).not.toContain(url);
  await first(channels.summarisePull, { ...pr, id: randomUUID(), commit: sha });
  expect(engine.summarisePull.mock.lastCall?.at(-1)).toEqual(guidance);
  db.close();
  db = new SqliteStore(path);
  const reopened = host();
  await expect(reopened(channels.getPreferences, {})).resolves.toMatchObject({
    repositories: [url],
    autoSummarise: false,
    models: { github: "desktop-model" },
  });
  await expect(reopened(channels.getPullDetails, pr)).resolves.toMatchObject({
    cached: {
      pull: report,
      files: [{ path: "a.ts" }],
      commits: [{ id: sha, report }],
    },
  });
  contents = false;
  const limited = await reopened(channels.getPullDetails, pr);
  expect(limited).toMatchObject({
    cached: {
      pull: report,
      commits: [{ id: sha, error: expect.stringContaining("Contents") }],
    },
  });
  expect(limited).not.toHaveProperty("cached.commits.0.report");
  expect(limited).not.toHaveProperty("cached.commitHistory");
  const olderProfile = await reopened(channels.getPullDetails, {
    ...pr,
    model: "new-model",
  });
  expect(olderProfile).toMatchObject({
    cached: {
      pull: { ...report, previous: true },
      files: [{ path: "a.ts", report: { previous: true } }],
      commits: [{ id: sha, error: expect.stringContaining("Contents") }],
    },
  });
  expect(olderProfile).not.toHaveProperty("cached.commits.0.report");
  await expect(
    reopened(channels.summarisePull, { ...pr, id: randomUUID() }),
  ).resolves.toMatchObject({
    headCommit: sha,
  });
  revoked = true;
  await expect(reopened(channels.getPullDetails, pr)).rejects.toThrow(/401/);
  revoked = false;
  sha = "b".repeat(40);
  const updated = await reopened(channels.getPullDetails, pr);
  expect(updated).toMatchObject({
    cached: {
      pull: { ...report, previous: true },
      files: [{ path: "a.ts", report: { previous: true } }],
    },
  });
  expect(updated).not.toHaveProperty("cached.commits");
  expect(engine.summariseFile).toHaveBeenCalledTimes(1);
  expect(engine.summarisePull).toHaveBeenCalledTimes(3);

  const upgraded = host(true);
  const restored = (await upgraded(
    channels.getPullDetails,
    pr,
  )) as ReviewedPullDetails;
  const id = restored.cached?.pull?.chatId;
  expect.assert(id);
  const question = "Which callers changed?";
  const { thread } = (await upgraded(channels.reviewChat, {
    ...pr,
    request: { action: "ask", id, question, expectedTurns: 0 },
  })) as ReviewChatResult;
  expect.assert(thread);
  expect(answerReview.mock.lastCall?.at(-1)).toEqual(guidance);
  expect(JSON.stringify(record.mock.calls)).not.toContain(guidance.repository);
  db.close();
  db = new SqliteStore(path);
  const restarted = host(true);
  const read = { ...pr, request: { action: "read", id } };
  await expect(restarted(channels.reviewChat, read)).resolves.toMatchObject({
    thread: { id, turns: [{ question, answer: "Only its name changed." }] },
  });
  revoked = true;
  await expect(restarted(channels.reviewChat, read)).rejects.toThrow(/401/);
  const restart = {
    ...pr,
    request: { action: "restart", id, expectedUpdatedAt: thread.updatedAt },
  };
  await expect(restarted(channels.reviewChat, restart)).rejects.toThrow(/401/);
  expect(titleConversation).not.toHaveBeenCalled();
  revoked = false;
  let releaseTitle!: (title: string) => void;
  titleConversation.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        releaseTitle = resolve;
      }),
  );
  await expect(restarted(channels.reviewChat, restart)).resolves.toMatchObject({
    thread: { id, turns: [] },
  });
  await expect(
    restarted(channels.reviewChat, { ...pr, request: { action: "list" } }),
  ).resolves.toMatchObject({
    threads: expect.arrayContaining([
      expect.objectContaining({
        archived: true,
        title: question,
      }),
    ]),
  });
  await restarted(channels.removeRepository, url);
  expect(titleConversation.mock.calls[0][2].aborted).toBe(true);
  releaseTitle("Callers after the rename");
  await setImmediate();
  await expect(restarted(channels.reviewChat, read)).rejects.toThrow(
    /no longer available/,
  );
});

it("does not restore a removed repository when an earlier connection check finishes", async () => {
  const url = "https://github.com/example/repo";
  const handlers = new Map<string, Parameters<RegisterRepositoryHandler>[2]>();
  const saveRepository = vi.fn();
  const removeRepository = vi.fn();
  registerRepositoryHandlers(
    (channel, _, handle) => handlers.set(channel, handle),
    {
      read: async () => ({ mode: "github", token: "fixture" }),
      profile: async () => ({
        credentials: { mode: "github", token: "fixture" },
        repositories: [],
      }),
      saveRepository,
      removeRepository,
    },
    {
      listReviewModels: vi.fn(),
      summarisePull: vi.fn(),
      summariseFile: vi.fn(),
    },
    { activeReviews: new Map() },
  );
  const connect = handlers.get(channels.connectRepository);
  const remove = handlers.get(channels.removeRepository);
  expect.assert(connect && remove);
  let release!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const provider = vi.spyOn(globalThis, "fetch").mockReturnValue(response);
  onTestFinished(() => provider.mockRestore());
  const pending = connect({ url, auth: "github" }, vi.fn());
  await vi.waitFor(() => expect(provider).toHaveBeenCalledOnce());
  await remove(url, vi.fn());
  release(Response.json([]));
  await expect(pending).rejects.toThrow(/connection has changed/);
  expect(removeRepository).toHaveBeenCalledWith(url);
  expect(saveRepository).not.toHaveBeenCalled();
});

it("clears desktop review data without removing repository access or preferences", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("desktop");
  const prefs = db.scope("desktop-preferences");
  const url = "https://github.com/private-team/private-project";
  const handlers = new Map<string, Parameters<RegisterRepositoryHandler>[2]>();
  const removeRepository = vi.fn();
  registerRepositoryHandlers(
    (channel, _, run) => handlers.set(channel, run),
    {
      read: vi.fn(),
      profile: vi.fn(),
      saveRepository: vi.fn(),
      removeRepository,
    },
    {
      listReviewModels: vi.fn(),
      summarisePull: vi.fn(),
      summariseFile: vi.fn(),
    },
    { activeReviews: new Map() },
    scope,
    prefs,
  );
  const clear = handlers.get(channels.clearReviewData);
  expect.assert(clear);
  scope.set(url, "private-chat", "private-thread", "private-answer");
  prefs.set("", "settings", "current", { autoSummarise: false });
  await expect(clear({ url }, vi.fn())).rejects.toThrow(
    "Invalid clear review data request.",
  );
  expect(scope.has(url, "private-chat", "private-thread")).toBe(true);
  await clear(undefined, vi.fn());
  expect(scope.has(url, "private-chat", "private-thread")).toBe(false);
  expect(prefs.get("", "settings", "current")).toEqual({
    autoSummarise: false,
  });
  expect(removeRepository).not.toHaveBeenCalled();
});

it("waits for a host model slot before the desktop handler lists GitHub models", async () => {
  const credentials = { mode: "github", token: "test-only" } as const;
  const models = [{ id: "example", name: "Example" }];
  const read = vi.fn(async () => credentials);
  const listReviewModels = vi.fn(async () => models);
  const handlers = new Map<string, Parameters<RegisterRepositoryHandler>[2]>();
  registerRepositoryHandlers(
    (channel, _, handle) => handlers.set(channel, handle),
    {
      read,
      profile: vi.fn(),
      saveRepository: vi.fn(),
      removeRepository: vi.fn(),
    },
    { listReviewModels, summarisePull: vi.fn(), summariseFile: vi.fn() },
    { activeReviews: new Map() },
  );
  const listing = handlers.get(channels.listReviewModels);
  expect.assert(listing);

  const slots = new SessionReviewSlots();
  slots.setLimit(reviewConcurrency);
  const signal = new AbortController().signal;
  const releases: (() => void)[] = [];
  const started = vi.fn();
  const jobs = Array.from({ length: reviewConcurrency }, () => {
    const gate = new Promise<void>((resolve) => releases.push(resolve));
    return slots.run(signal, () => {
      started();
      return gate;
    });
  });
  try {
    await setImmediate();
    expect(started).toHaveBeenCalledTimes(reviewConcurrency);
    const result = listing(undefined, vi.fn());
    await setImmediate();
    expect(read).toHaveBeenCalledOnce();
    expect(listReviewModels).not.toHaveBeenCalled();

    releases[0]();
    await expect(result).resolves.toEqual(models);
    expect(listReviewModels).toHaveBeenCalledExactlyOnceWith(
      credentials,
      expect.any(AbortSignal),
    );
  } finally {
    for (const release of releases) release();
    await Promise.all(jobs);
  }
});
