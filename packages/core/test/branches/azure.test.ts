import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  getBranchComparison,
  listBranches,
  openBranchComparison,
  reviewBranch,
  reviewBranchFile,
} from "../../src/branches/review";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { ReviewChats } from "../../src/chat/review-chats";
import { StaleFileDiffError } from "../../src/repository/errors";
import {
  ancestor,
  base,
  branch,
  credentials,
  engine,
  grant,
  head,
  request,
  signal,
} from "./fixture";

const project = {
  ...grant,
  url: "https://dev.azure.com/org/My%20Project/_git/repo",
};
const root = "/org/My%20Project/_apis/git/repositories/repo";
const cursor = "private/b+%=";
function azure(fillBudget = false) {
  const prefix = fillBudget
    ? [
        ...Array.from({ length: 4 }, (_, n) => ({
          changeType: "add",
          item: { path: `/bulk${n}.txt`, gitObjectType: "blob" },
        })),
        {
          changeType: "add",
          item: { path: "/records.csv", gitObjectType: "blob" },
        },
      ]
    : [];
  const refs = {
    head,
    prefixOnly: false,
    hideOriginal: false,
    unchanged: false,
  };
  const reads: [string | null, string | null][] = [];
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    expect(init.method).toBe("GET");
    expect(url.origin).toBe("https://dev.azure.com");
    expect(url.pathname.startsWith(root)).toBe(true);
    expect(new Headers(init.headers).get("Authorization")).toBe(
      `Basic ${btoa(`:${project.token}`)}`,
    );
    const path = url.pathname.slice(root.length),
      params = url.searchParams;
    expect(params.get("api-version")).toBe("7.1");
    if (!path) return Response.json({ defaultBranch: "refs/heads/trunk" });
    if (path === "/refs") {
      if (params.get("filter") === "heads/") {
        const next = params.get("continuationToken");
        if (next !== null) expect(next).toBe(cursor);
        const names = next ? [branch] : ["trunk", "-unsupported", "release"];
        return Response.json(
          { value: names.map((n) => ({ name: `refs/heads/${n}` })) },
          { headers: next ? {} : { "x-ms-continuationtoken": cursor } },
        );
      }
      const filter = params.get("filter");
      expect(["heads/trunk", "heads/release", `heads/${branch}`]).toContain(
        filter,
      );
      return Response.json({
        value: [
          {
            name: `refs/${filter}${refs.prefixOnly ? "-other" : ""}`,
            objectId: filter === `heads/${branch}` ? refs.head : base,
          },
        ],
      });
    }
    if (path === "/diffs/commits") {
      expect(Object.fromEntries(params)).toMatchObject({
        baseVersion: base,
        targetVersion: head,
        baseVersionType: "commit",
        targetVersionType: "commit",
        diffCommonCommit: "true",
      });
      const next = params.get("$skip") !== "0";
      if (next) expect(params.get("$skip")).toBe(String(2 + prefix.length));
      return Response.json({
        baseCommit: base,
        targetCommit: head,
        commonCommit: ancestor,
        aheadCount: 1,
        allChangesIncluded: next,
        changes: next
          ? [
              {
                changeType: "add",
                item: { path: "/binary", gitObjectType: "blob" },
              },
              {
                changeType: "edit",
                item: { path: "/vendor", gitObjectType: "commit" },
              },
            ]
          : [
              ...prefix,
              {
                changeType: "edit",
                item: { path: "/src", gitObjectType: "tree" },
              },
              {
                changeType: "edit, rename",
                originalPath: "/old.ts",
                item: { path: "/src/new.ts", gitObjectType: "blob" },
              },
            ],
      });
    }
    if (path === "/items") {
      const name = params.get("path"),
        version = params.get("versionDescriptor.version");
      reads.push([name, version]);
      if (fillBudget && name?.startsWith("/bulk") && version === head)
        return Response.json({ content: `${"x".repeat(513_000)}\n` });
      if (name === "/binary")
        return Response.json({ contentMetadata: { isBinary: true } });
      if (name === "/old.ts" && version === ancestor)
        return refs.hideOriginal
          ? new Response(null, { status: 403 })
          : Response.json({ content: "before\n" });
      if (name === "/src/new.ts" && version === head)
        return Response.json({
          content: refs.unchanged ? "before\n" : "after\n",
        });
      throw Error("Unexpected path or unpinned item read");
    }
    if (path !== "/commits") throw Error("Unexpected Azure request");
    expect(Object.fromEntries(params)).toMatchObject({
      "searchCriteria.itemVersion.version": base,
      "searchCriteria.compareVersion.version": head,
      "searchCriteria.compareVersion.versionType": "commit",
      "searchCriteria.itemVersion.versionType": "commit",
    });
    return Response.json({
      value: [
        {
          commitId: head,
          comment: "Move draft\n\nDetails",
          committer: { date: "2026-01-01T00:00:00Z" },
        },
      ],
    });
  });
  return { refs, reads };
}
afterEach(() => vi.unstubAllGlobals());

it("reviews an Azure relocation only after comparing both paths at their pinned commits", async () => {
  const { refs, reads } = azure();
  refs.unchanged = true;
  const compare = () =>
    getBranchComparison(project, credentials, branch, signal);
  const comparison = await compare();
  expect(reads).toContainEqual(["/old.ts", ancestor]);
  expect(reads).toContainEqual(["/src/new.ts", head]);
  const model = engine();
  await reviewBranch(model, {
    ...request(comparison.revision),
    grant: project,
  });
  expect(model.summarisePull.mock.calls[0][1]).toMatchObject({
    reviewedChangedLines: 0,
    changes: expect.arrayContaining([
      expect.objectContaining({
        previousPath: "/old.ts",
        path: "/src/new.ts",
        patch:
          "similarity index 100%\nrename from /old.ts\nrename to /src/new.ts",
        partial: false,
      }),
    ]),
  });
  refs.hideOriginal = true;
  expect((await compare()).files.items[0]).toMatchObject({ partial: true });
});

it("reads only the selected Azure versions, then reauthorises a budget-deferred review and its conversations", async () => {
  const { reads, refs } = azure(true);
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = db.scope("branch");
  const chats = new ReviewChats(store);
  const open = () =>
    openBranchComparison(project, credentials, branch, signal, {
      store,
      chats,
    });
  const path = "/src/new.ts";
  const initial = await open();
  expect(initial.files.items.find((file) => file.path === path)).toMatchObject({
    partial: true,
    deferred: true,
  });
  expect(reads.map(([name]) => name)).toEqual([
    "/bulk0.txt",
    "/bulk1.txt",
    "/bulk2.txt",
    "/bulk3.txt",
  ]);
  const options = {
    ...request(initial.revision),
    grant: project,
    store,
    chats,
  };
  const model = { ...engine(), answerReview: vi.fn(async () => "It moved.") };
  reads.length = 0;
  const reviewed = await reviewBranchFile(model, { ...options, path });
  expect(reads).toEqual([
    ["/old.ts", ancestor],
    [path, head],
  ]);
  const reopened = await open();
  expect(reopened.cached?.files).toEqual([reviewed]);
  expect(reopened.files.items.find((file) => file.path === path)).toEqual({
    path,
    previousPath: "/old.ts",
    status: "edit, rename",
    deferred: true,
    partial: true,
    fingerprint: reviewed.fingerprint,
    fullChangedLines: 2,
  });
  const { overview } = await reviewBranch(model, {
    ...options,
    overviewOnly: true,
  });
  expect(overview.coverage).toMatchObject({
    reviewed: 1,
    reusedFiles: 1,
    listed: 7,
    listTruncated: false,
    excludedFiles: 1,
  });
  expect(model.summarisePull.mock.calls[0][1]).toMatchObject({
    partial: true,
    reviewedChangedLines: 2,
  });
  expect((await open()).cached?.overview).toEqual(overview);
  const ids = [reviewed.report.chatId, overview.chatId];
  for (const id of ids) {
    expect.assert(id);
    await chats.request(model, options, {
      action: "ask",
      id,
      question: "Why?",
      expectedTurns: 0,
    });
  }
  refs.hideOriginal = true;
  expect((await open()).cached).toBeUndefined();
  for (const id of ids)
    await expect(
      chats.request(model, options, { action: "read", id }),
    ).rejects.toThrow("no longer available");
  expect(await chats.request(model, options, { action: "list" })).toEqual({
    threads: [],
  });
  expect(model.summariseFile).toHaveBeenCalledTimes(1);
});

it("withholds Azure branch file and overview conversations when original file access changes but the ref does not", async () => {
  const { refs } = azure();
  const targetBranch = () => "release";
  const { revision } = await getBranchComparison(
    project,
    credentials,
    branch,
    signal,
    targetBranch,
  );
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const chats = new ReviewChats(db.scope("desktop"));
  const input = { ...request(revision), grant: project, chats, targetBranch };
  const reviewed = await reviewBranch(engine(), input);
  const model = { answerReview: vi.fn(async () => "It moved.") };
  const ids = [reviewed.files[0].report.chatId, reviewed.overview.chatId];
  for (const id of ids) {
    expect.assert(id);
    await chats.request(model, input, {
      action: "ask",
      id,
      expectedTurns: 0,
      question: "Where is the renamed code?",
    });
  }
  refs.hideOriginal = true;
  for (const id of ids)
    await expect(
      chats.request(model, input, { action: "read", id }),
    ).rejects.toThrow("no longer available");
  expect(await chats.request(model, input, { action: "list" })).toEqual({
    threads: [],
  });
  await expect(
    chats.request(model, input, {
      action: "ask",
      id: ids[1],
      expectedTurns: 1,
      question: "Can I see it?",
    }),
  ).rejects.toThrow("evidence");
  expect(model.answerReview).toHaveBeenCalledTimes(2);
});

it("follows an opaque Azure heads cursor and rejects a prefix-only ref match", async () => {
  const { refs } = azure();
  const page = await listBranches(project, credentials, 1, signal);
  expect(page).toEqual({
    defaultBranch: "trunk",
    branches: ["release"],
    more: true,
    cursor,
  });
  await expect(
    listBranches(project, credentials, page.cursor, signal),
  ).resolves.toEqual({
    defaultBranch: "trunk",
    branches: [branch],
    more: false,
  });
  refs.prefixOnly = true;
  await expect(
    getBranchComparison(project, credentials, branch, signal),
  ).rejects.toThrow("unexpected branch comparison");
});

it("reviews paged Azure changes from pinned file versions, excluding folders, binary and target-only changes", async () => {
  const { reads, refs } = azure();
  const comparison = await getBranchComparison(
    project,
    credentials,
    branch,
    signal,
  );
  expect(comparison).toMatchObject({
    head,
    base,
    mergeBase: ancestor,
    files: {
      truncated: false,
      items: [
        {
          path: "/src/new.ts",
          previousPath: "/old.ts",
          patch: expect.stringContaining("-before\n+after"),
          partial: false,
        },
        { path: "/binary", partial: true },
        { path: "/vendor", partial: true },
      ],
    },
    commits: { truncated: false, items: [{ id: head, message: "Move draft" }] },
  });
  expect(reads).toEqual(
    expect.arrayContaining([
      ["/old.ts", ancestor],
      ["/src/new.ts", head],
      ["/binary", head],
    ]),
  );
  const model = engine(),
    input = { ...request(comparison.revision), grant: project };
  const result = await reviewBranch(model, input);
  expect(result.files.map((f) => f.path)).toEqual(["/src/new.ts"]);
  expect(model.summarisePull.mock.calls[0][1]).toMatchObject({
    branchComparison: true,
    partial: true,
  });
  model.summarisePull.mockImplementationOnce(async (...args) => {
    refs.head = "d".repeat(40);
    return engine().summarisePull(...args);
  });
  await expect(reviewBranch(model, input)).rejects.toBeInstanceOf(
    StaleFileDiffError,
  );
});
