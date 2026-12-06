import { createHash, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, assert, expect, it, onTestFinished, vi } from "vitest";
import { ReviewCache } from "../../src/cache/review-cache";
import { SqliteStore } from "../../src/cache/sqlite-store";
import {
  chatKind,
  indexKind,
  type StoredChat,
} from "../../src/chat/conversation";
import { ReviewChats } from "../../src/chat/review-chats";
import type {
  AnalysisEngine,
  PullReport,
  ReviewedPullDetails,
} from "../../src/contracts/api";
import type { CachedFileReport } from "../../src/contracts/reports";
import { readFileChange } from "../../src/diff/file-change";
import { PreparedPulls } from "../../src/pulls/details";
import { SessionReviewSlots } from "../../src/review/scheduler";
import {
  openReviewedPull,
  summariseSelection,
} from "../../src/review/selection";
import { fixtureScores } from "../fixtures/risk-scores";

const grant = {
  url: "https://github.com/example/chat",
  auth: "github",
} as const;
const credentials = { mode: "github", token: "fixture-token" } as const;
const opts = {
  grant,
  credentials,
  number: 1,
  signal: new AbortController().signal,
  slots: new SessionReviewSlots(),
};
const report = {
  level: "ok",
  scores: fixtureScores(0),
  summary: "Sets a retry limit.\n\nRequests stop after three attempts.",
} as const;
const engine = {
  combineFileSummaries: async () => ({ summary: report.summary }),
  summariseFile: vi.fn<AnalysisEngine["summariseFile"]>(async () => ({
    ...report,
    findings: [],
  })),
  summarisePull: vi.fn<AnalysisEngine["summarisePull"]>(async () => report),
  answerReview: vi.fn<AnalysisEngine["answerReview"]>(
    async () => "It stops after three attempts.",
  ),
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("restores file discussion markers in batches without reading transcripts or reviving expired history", () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("signed-in");
  const chats = new ReviewChats(scope);
  const files = Array.from({ length: 1000 }, (_, i) => ({
    path: `${i}.ts`,
    fingerprint: `patch-${i}`,
    report: { ...report, findings: [], chatId: `file-${i}` },
  }));
  const details: ReviewedPullDetails = {
    title: "PR",
    description: "",
    commits: { items: [], truncated: false },
    files: { items: [], truncated: false },
    cached: { files },
  };
  scope.transaction(() => {
    for (const [i, file] of files.entries()) {
      const { chatId } = file.report;
      scope.set(
        grant.url,
        chatKind(1),
        chatId,
        { turns: [] },
        i === 1 ? 0 : undefined,
      );
      if (i !== 2) scope.set(grant.url, indexKind(1), chatId, { id: chatId });
    }
  });
  const exists = vi.spyOn(scope, "has"),
    reads = vi.spyOn(scope, "get"),
    batches = vi.spyOn(scope, "existingKeys"),
    writes = vi.spyOn(scope, "set");
  chats.restore(grant.url, 1, details);
  expect(details.cached?.files.filter((f) => f.discussed)).toHaveLength(998);
  expect(details.cached?.files[1].discussed).toBeUndefined();
  expect(details.cached?.files[2].discussed).toBeUndefined();
  expect(writes).toHaveBeenCalledOnce();
  writes.mockClear();
  batches.mockClear();
  chats.restore(grant.url, 1, details);
  expect(batches).toHaveBeenCalledTimes(2);
  expect(exists).not.toHaveBeenCalled();
  expect(reads).not.toHaveBeenCalled();
  expect(writes).not.toHaveBeenCalled();
});

it("does not link a transcript evicted by the transaction that restores another chat", () => {
  const path = join(tmpdir(), `hodges-chat-budget-${randomUUID()}.sqlite`);
  const db = new SqliteStore(path);
  onTestFinished(() => {
    db.close();
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true });
  });
  const scope = db.scope("signed-in");
  scope.set(grant.url, chatKind(1), "old", {
    turns: [{ question: "q", answer: "a".repeat(4096) }],
  });
  scope.set(grant.url, indexKind(1), "old", { id: "old" });
  scope.set(grant.url, "filler", "one", null);
  const seed = new DatabaseSync(path);
  try {
    // Fill the accounted budget without materialising a 128 MiB test payload.
    seed.exec(
      "UPDATE cache SET bytes=134217728-(SELECT SUM(bytes) FROM cache WHERE kind<>'filler') WHERE kind='filler'",
    );
  } finally {
    seed.close();
  }
  const details: ReviewedPullDetails = {
    title: "PR",
    description: "",
    commits: { items: [], truncated: false },
    files: { items: [], truncated: false },
    cached: {
      files: ["old", "new"].map((id) => ({
        path: `${id}.ts`,
        fingerprint: id,
        report: { ...report, findings: [], chatId: id },
      })),
    },
  };
  new ReviewChats(scope).restore(grant.url, 1, details);
  expect(scope.has(grant.url, chatKind(1), "old")).toBe(false);
  expect(scope.has(grant.url, indexKind(1), "old")).toBe(true);
  expect(details.cached?.files[0].discussed).toBeUndefined();
  expect(details.cached?.files[0].report.chatId).toBeUndefined();
  expect(details.cached?.files[1].report.chatId).toBe("new");
});

it("resumes the last current transcript in one live PR read without listing history, and still checks Contents access", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("session");
  const chats = new ReviewChats(scope);
  const head = "b".repeat(40);
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) =>
      String(input).includes("/git/commits/")
        ? new Response(null, { status: 403 })
        : Response.json({ number: 1, title: "Fixture", head: { sha: head } }),
    );
  const current = chats.capture<PullReport>(grant.url, 1, report, {
    label: "PR review",
    needsContents: false,
    evidence: {},
  });
  const restricted = chats.capture<PullReport>(grant.url, 1, report, {
    label: "File: private.ts",
    needsContents: true,
    head,
    evidence: {},
  });
  const read = await chats.request(engine, opts, {
    action: "read",
    id: current.chatId,
  });
  provider.mockClear();
  const history = vi.spyOn(scope, "history");
  expect(
    await chats.request(engine, opts, {
      action: "resume",
      ids: [current.chatId],
    }),
  ).toEqual(read);
  expect(provider).toHaveBeenCalledOnce();
  expect(history).not.toHaveBeenCalled();
  expect(
    await chats.request(engine, opts, { action: "resume", ids: [] }),
  ).toMatchObject({ threads: [] });
  await expect(
    chats.request(engine, opts, {
      action: "resume",
      file: "private.ts",
      ids: [restricted.chatId],
    }),
  ).rejects.toThrow(/403/);
  await expect(
    chats.request(engine, opts, { action: "resume", ids: ["not-an-id"] }),
  ).rejects.toThrow(/Invalid conversation selection/);
});

it.each(["PR patch", "reconstructed", "legacy"])(
  "restores a GitHub line conversation with its required access: %s",
  async (source) => {
    const db = new SqliteStore(":memory:");
    onTestFinished(() => db.close());
    const scope = db.scope("signed-in");
    const head = "a".repeat(40),
      base = "b".repeat(40);
    let liveHead = head,
      allowed = true;
    const checked: string[] = [];
    const text = "example\n";
    const blob = createHash("sha1")
      .update(`blob ${text.length}\0${text}`)
      .digest("hex");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname.endsWith("/1"))
        return Response.json({
          number: 1,
          title: "Changes",
          head: { sha: liveHead },
          base: { sha: base },
        });
      if (pathname.endsWith("/files"))
        return Response.json([
          {
            filename: "one.ts",
            status: "added",
            sha: blob,
            ...(source !== "reconstructed" && {
              patch: "@@ -0,0 +1 @@\n+example",
            }),
          },
        ]);
      if (pathname.endsWith(`/git/blobs/${blob}`)) return new Response(text);
      if (pathname.includes("/git/commits/")) {
        checked.push(pathname.slice(pathname.lastIndexOf("/") + 1));
        return allowed
          ? Response.json({ sha: head })
          : new Response(null, { status: 403 });
      }
      throw new Error("Unexpected provider read");
    });
    const file = await readFileChange(
      grant,
      credentials,
      1,
      "one.ts",
      opts.signal,
      scope,
    );
    assert(file.kind === "patch" && file.revision);
    const lines = {
      action: "lines",
      selection: {
        path: file.path,
        revision: file.revision,
        fingerprint: file.fingerprint,
        side: "after",
        start: 1,
        end: 1,
      },
    } as const;
    const { thread } = await new ReviewChats(scope).request(
      engine,
      opts,
      lines,
    );
    assert(thread);
    const { id } = thread;
    if (source === "legacy") {
      const saved = scope.get<StoredChat>(grant.url, chatKind(1), id);
      assert(saved?.lineRevision);
      delete saved.githubPullPatch;
      delete saved.head;
      scope.set(grant.url, chatKind(1), id, saved);
    }
    const chats = new ReviewChats(scope);
    const ask = {
      action: "ask",
      id,
      expectedTurns: 0,
      question: "Explain the change.",
    } as const;
    allowed = false;
    if (source !== "PR patch") {
      await expect(chats.request(engine, opts, ask)).rejects.toThrow(/403/);
      expect(engine.answerReview).not.toHaveBeenCalled();
      if (source === "legacy")
        await expect(chats.request(engine, opts, lines)).rejects.toThrow(/403/);
      allowed = true;
    }
    await chats.request(engine, opts, ask);
    liveHead = "c".repeat(40);
    checked.length = 0;
    expect(
      (await chats.request(engine, opts, { action: "read", id })).thread?.turns,
    ).toHaveLength(1);
    expect(checked).toEqual(source === "PR patch" ? [] : [head]);
  },
);

it("streams a usable chat link when a reused file's transcript was evicted", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = db.scope("signed-in");
  const chats = new ReviewChats(store);
  const request = { ...opts, cache: new ReviewCache(store), chats };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const path = new URL(String(address)).pathname;
    if (path.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "Change",
        head: { sha: "a".repeat(40) },
        base: { sha: "b".repeat(40) },
      });
    if (path.endsWith("/files"))
      return Response.json([
        { filename: "retry.ts", status: "added", patch: "+retry()" },
      ]);
    return Response.json([]);
  });
  const first = await summariseSelection(engine, request);
  const id = "fileReviews" in first && first.fileReviews?.[0]?.report.chatId;
  assert(id);
  await chats.request(engine, opts, {
    action: "ask",
    id,
    question: "Why?",
    expectedTurns: 0,
  });
  store.delete(grant.url, chatKind(1), id);
  const reused: CachedFileReport[] = [];
  await summariseSelection(engine, {
    ...request,
    execution: {
      progress(event) {
        if (event.kind === "file-done" && event.reused) reused.push(event.file);
      },
    },
  });
  expect(engine.summariseFile).toHaveBeenCalledOnce();
  expect(reused.map((file) => file.report.chatId)).toEqual([id]);
  expect(reused[0].discussed).toBeUndefined();
  expect(
    (await chats.request(engine, opts, { action: "read", id })).thread?.turns,
  ).toEqual([]);
});

it("keeps the original PR, file and parent-relative commit evidence and reopens conversations after a fresh review and restart", async () => {
  const path = join(tmpdir(), `hodges-chat-${randomUUID()}.sqlite`);
  let db = new SqliteStore(path);
  onTestFinished(() => {
    db.close();
    for (const suffix of ["", "-shm", "-wal"])
      rmSync(path + suffix, { force: true });
  });
  let scope = db.scope("signed-in");
  let chats = new ReviewChats(scope);
  const cache = new ReviewCache(scope);
  const first = "a".repeat(40);
  let head = first;
  const file =
    "const limit = 3;\nexport const mayRetry = attempts => attempts < limit;\n";
  const blob = createHash("sha1")
    .update(`blob ${Buffer.byteLength(file)}\0${file}`)
    .digest("hex");
  let contents = true;
  const row = {
    filename: "retry.ts",
    status: "modified",
    sha: blob,
    patch: "+PR change",
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
    const { pathname } = new URL(String(address));
    if (pathname.endsWith("/pulls/1"))
      return Response.json({
        number: 1,
        title: "Limit retries",
        body: "Stop retrying forever.",
        head: { sha: head },
        base: { sha: "b".repeat(40) },
      });
    if (pathname.endsWith("/pulls/1/files")) return Response.json([row]);
    if (pathname.endsWith("/pulls/1/commits")) return Response.json([]);
    if (pathname.endsWith(`/git/blobs/${blob}`)) return new Response(file);
    if (pathname.includes("/git/commits/"))
      return contents
        ? Response.json({ sha: pathname.split("/").at(-1) })
        : new Response(null, { status: 403 });
    if (pathname.endsWith(`/commits/${first}`))
      return Response.json({
        sha: first,
        commit: { message: "Only the retry loop" },
        files: [{ ...row, patch: "+commit change" }],
      });
    throw Error(`Unexpected provider request: ${pathname}`);
  });
  const review = (commit?: string) =>
    summariseSelection(engine, { ...opts, cache, chats, commit });
  const pr = await review(),
    commit = await review(first);
  assert("fileReviews" in pr);
  const ids = [pr.chatId, pr.fileReviews?.[0]?.report.chatId, commit.chatId];
  const ask = (id: string, question: string, expectedTurns = 0) =>
    chats.request(engine, opts, { action: "ask", id, question, expectedTurns });
  for (const id of ids) {
    assert(typeof id === "string");
    await ask(id, "Why does this matter?");
  }
  const inputs = engine.answerReview.mock.calls.map((call) =>
    JSON.stringify(call[1].evidence),
  );
  expect(inputs[0]).toContain("+PR change");
  expect(inputs[1]).toContain("mayRetry");
  expect(inputs[2]).toContain("+commit change");
  expect(inputs[2]).toContain("Only the retry loop");
  expect(inputs[2]).toContain("mayRetry");
  expect(inputs[2]).not.toContain("+PR change");
  expect(
    inputs.every(
      (text) =>
        text.includes("Limit retries") && !text.includes(credentials.token),
    ),
  ).toBe(true);

  const cachedFile = pr.fileReviews?.[0];
  assert(cachedFile);
  const manual = await summariseSelection(engine, {
    ...opts,
    cache,
    chats,
    selection: { path: cachedFile.path, fingerprint: cachedFile.fingerprint },
  });
  assert(manual.chatId && manual.chatId !== ids[1]);
  expect(
    (await chats.request(engine, opts, { action: "read", id: manual.chatId }))
      .thread,
  ).toMatchObject({
    label: "File: retry.ts",
    filePath: "retry.ts",
    head: first,
    turns: [],
  });
  head = "c".repeat(40);
  const fresh = await summariseSelection(engine, {
    ...opts,
    cache,
    chats,
    execution: { fresh: true },
  });
  expect(fresh.chatId).not.toBe(pr.chatId);
  const index = JSON.stringify(["chat-history", opts.number]);
  const listed = (await chats.request(engine, opts, { action: "list" }))
    .threads;
  const commitThread = listed?.find((item) => item.id === commit.chatId);
  assert(commitThread?.commit === first);
  const fileThread = listed?.find((item) => item.id === ids[1]);
  assert(fileThread?.filePath === cachedFile.path);
  scope.set(grant.url, index, fileThread.id, {
    id: fileThread.id,
    label: fileThread.label,
    updatedAt: fileThread.updatedAt,
  });
  // Simulate reopening an index saved before commit links were available.
  scope.set(grant.url, index, commitThread.id, {
    id: commitThread.id,
    label: commitThread.label,
    updatedAt: commitThread.updatedAt,
  });
  db.close();
  db = new SqliteStore(path);
  scope = db.scope("signed-in");
  chats = new ReviewChats(scope);
  const restored = (await chats.request(engine, opts, { action: "list" }))
    .threads;
  expect(restored?.map((t) => t.id).sort()).toEqual(ids.slice().sort());
  expect(restored?.find((item) => item.id === fileThread.id)?.filePath).toBe(
    cachedFile.path,
  );
  expect(restored?.find((item) => item.id === commit.chatId)).toEqual(
    commitThread,
  );
  const old = ids[1];
  assert(typeof old === "string");
  const reply = await ask(old, "What happens after that?", 1);
  expect(reply.thread).toMatchObject({
    head: first,
    reviewSummary: report.summary,
    turns: [
      {
        question: "Why does this matter?",
        answer: "It stops after three attempts.",
      },
      {
        question: "What happens after that?",
        answer: "It stops after three attempts.",
      },
    ],
  });
  expect(engine.answerReview.mock.lastCall?.[1].recentTurns).toEqual(
    reply.thread?.turns.slice(0, 1),
  );
  await expect(ask(old, "Stale tab", 0)).rejects.toThrow(/changed/);
  await expect(
    new ReviewChats(db.scope("someone-else")).request(engine, opts, {
      action: "read",
      id: old,
    }),
  ).rejects.toThrow(/no longer available/);
  contents = false;
  await expect(
    chats.request(engine, opts, { action: "read", id: old }),
  ).rejects.toThrow(/403/);
  await expect(ask(old, "More?", 2)).rejects.toThrow(/403/);
  expect(engine.answerReview).toHaveBeenCalledTimes(4);
});

it.each([true, false])(
  "reuses unchanged file conversations on a new head and rebuilds the overview (original review had chat: %s)",
  async (hadChat) => {
    const db = new SqliteStore(":memory:");
    onTestFinished(() => db.close());
    const store = db.scope("signed-in");
    const chats = new ReviewChats(store);
    const original = "a".repeat(40);
    let head = original;
    const largePatch = `@@ -0,0 +1 @@\n+${"x".repeat(49_000)}`;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/pulls/1"))
        return Response.json({
          number: 1,
          title: "Configure retries",
          head: { sha: head },
          base: { sha: "b".repeat(40) },
        });
      if (pathname.endsWith("/pulls/1/commits"))
        return Response.json([
          { sha: head, commit: { message: "Set limits" } },
        ]);
      if (pathname.endsWith("/pulls/1/files"))
        return Response.json([
          { filename: "retry.ts", status: "added", patch: "+retry()" },
          // Only the part beyond the preview limit changes on the second head.
          {
            filename: "large.ts",
            status: "added",
            patch: largePatch + head,
            sha: head,
          },
          {
            filename: head === original ? "old.ts" : "new.ts",
            status: "added",
            patch: "+setup()",
          },
        ]);
      throw Error(`Unexpected provider request: ${pathname}`);
    });
    const review = (withChat = true) =>
      summariseSelection(engine, {
        ...opts,
        cache: new ReviewCache(store),
        chats: withChat ? chats : undefined,
        execution: { fresh: true },
      });
    const originalReview = await review(hadChat);
    const prepared = new PreparedPulls();
    onTestFinished(() => prepared.clear());
    const opened = await openReviewedPull(prepared, new ReviewCache(store), {
      ...opts,
      chats,
    });
    expect(opened.files.items[0].lastCommit).toBe(original);
    const first = opened.cached;
    assert(first?.pull?.chatId);
    expect(first.pull.previous).toBeUndefined();
    if (hadChat) expect(first.pull.chatId).toBe(originalReview.chatId);
    const firstQuestion = await chats.request(engine, opts, {
      action: "ask",
      id: first.pull.chatId,
      question: "What changed?",
      expectedTurns: 0,
    });
    expect(firstQuestion.thread?.turns).toHaveLength(1);
    const unchanged = first.files.find((f) => f.path === "retry.ts");
    const id = unchanged?.report.chatId;
    assert(id);
    expect(first.files.some((file) => file.discussed)).toBe(false);
    await chats.request(engine, opts, {
      action: "ask",
      id,
      question: "Why retry?",
      expectedTurns: 0,
    });

    head = "c".repeat(40);
    engine.summariseFile.mockClear();
    const second = await review();
    assert("fileReviews" in second);
    expect(
      engine.summariseFile.mock.calls.map(([, f]) => f.path).sort(),
    ).toEqual(["large.ts", "large.ts", "new.ts"]);
    expect(second.fileReviews?.find((f) => f.path === "retry.ts")).toEqual({
      ...unchanged,
      report: { ...unchanged?.report, reviewedHead: head },
      discussed: true,
    });
    const reopened = await openReviewedPull(prepared, new ReviewCache(store), {
      ...opts,
      chats: new ReviewChats(store),
    });
    expect(
      reopened.cached?.files.filter((f) => f.discussed).map((f) => f.path),
    ).toEqual(["retry.ts"]);
    expect(
      second.fileReviews?.find((f) => f.path === "large.ts")?.report.chatId,
    ).not.toBe(first.files.find((f) => f.path === "large.ts")?.report.chatId);
    expect(second.chatId).not.toBe(first.pull?.chatId);
    expect(engine.summarisePull).toHaveBeenCalledTimes(2);
    expect(
      engine.summarisePull.mock.lastCall?.[1].changes.map((f) => f.path).sort(),
    ).toEqual(["large.ts", "new.ts", "retry.ts"]);
    expect(
      (await chats.request(engine, opts, { action: "read", id })).thread?.turns,
    ).toEqual([
      { question: "Why retry?", answer: "It stops after three attempts." },
    ]);
    // An explicit rerun of an already-current review still starts fresh.
    engine.summariseFile.mockClear();
    const rerun = await review();
    assert("fileReviews" in rerun);
    expect(rerun.fileReviews?.some((f) => f.discussed)).toBe(false);
    expect(engine.summariseFile).toHaveBeenCalledTimes(4);
  },
);

it("keeps pre-chat reviews distinct by scope and rejects invalid, failed or revoked turns without storing them", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("session");
  const chats = new ReviewChats(scope);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ number: 1, title: "One" }),
  );
  const details = (): ReviewedPullDetails => ({
    title: "One",
    description: "",
    files: { items: [], truncated: false },
    commits: { items: [], truncated: false },
    cached: {
      pull: report,
      files: [],
      commitHistory: [{ id: "a".repeat(40), report, reviewedAt: 10 }],
    },
  });
  const before = details(),
    reopened = details();
  chats.restore(grant.url, 1, before);
  chats.restore(grant.url, 1, reopened);
  const id = before.cached?.pull?.chatId;
  expect(id).toBeTruthy();
  expect(reopened.cached?.pull?.chatId).toBe(id);
  expect(before.cached?.commitHistory?.[0].report.chatId).not.toBe(id);
  const ask = (question: string) =>
    chats.request(engine, opts, {
      action: "ask",
      id,
      question,
      expectedTurns: 0,
    });
  await expect(ask(" ")).rejects.toThrow(/Invalid/);
  engine.answerReview.mockRejectedValueOnce(
    Object.assign(Error("Provider unavailable"), { status: 403 }),
  );
  await expect(ask("Why?")).rejects.toThrow("Provider unavailable");
  expect(engine.answerReview).toHaveBeenCalledOnce();
  expect(
    (await chats.request(engine, opts, { action: "list" })).threads,
  ).toEqual([]);
  engine.answerReview.mockImplementationOnce(async () => {
    scope.forget(grant.url);
    return "A late answer";
  });
  await expect(ask("Why?")).rejects.toThrow(/changed/);
  await expect(
    chats.request(engine, opts, { action: "read", id }),
  ).rejects.toThrow(/no longer available/);
});
