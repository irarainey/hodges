import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  getBranchComparison,
  listBranches,
  openBranchComparison,
  reviewBranch,
  reviewBranchFile,
} from "../../src/branches/review";
import { SqliteStore } from "../../src/cache/sqlite-store";
import {
  ancestor,
  base,
  branch,
  compare,
  credentials,
  data,
  engine,
  grant,
  head,
  provider,
  request,
  signal,
} from "./fixture";

afterEach(() => vi.unstubAllGlobals());

it("keeps excluded GitHub patches out of the budget and verifies an explicitly reviewed deferred diff on reopen", async () => {
  const response = data();
  const prefix = Array.from({ length: 4 }, (_, i) => ({
    ...response.files[0],
    filename: `records${i}.csv`,
    patch: `@@ -1 +1 @@\n-old\n+${"x".repeat(513_000)}`,
  }));
  response.files.unshift(...prefix);
  while (response.files.length < 300)
    response.files.push({
      ...response.files[6],
      filename: `thumb-${response.files.length}.png`,
    });
  provider(response);
  const first = await compare();
  expect(first.files.items.slice(0, 4).every((f) => !f.patch)).toBe(true);
  const model = engine();
  const whole = await reviewBranch(model, request(first.revision));
  expect(whole.overview.coverage).toMatchObject({
    listed: 2,
    reviewed: 1,
    excludedFiles: 298,
    listTruncated: true,
  });
  for (const file of prefix) file.filename += ".ts";
  const withoutRoom = await compare();
  const target = withoutRoom.files.items.find(
    (file) => file.path === "draft.ts",
  );
  expect(target).toMatchObject({
    partial: true,
    deferred: true,
    fingerprint: first.files.items[4].fingerprint,
  });
  expect(target?.patch).toBeUndefined();
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const host = { ...request(withoutRoom.revision), store: db.scope("branch") };
  const open = () =>
    openBranchComparison(grant, credentials, branch, signal, host);
  const result = await reviewBranchFile(model, { ...host, path: "draft.ts" });
  expect(result.fingerprint).toBe(target?.fingerprint);
  expect((await open()).cached?.files).toEqual([result]);
  await expect(
    reviewBranchFile(model, { ...host, path: "huge.ts" }),
  ).rejects.toThrow("No complete text diff");
  response.files[4].patch = "@@ -1 +1 @@\n-old\n+different";
  expect((await open()).cached).toBeUndefined();
});

it("lists only source candidates on the requested page without following provider URLs", async () => {
  provider();
  await expect(listBranches(grant, credentials, 2, signal)).resolves.toEqual({
    defaultBranch: "trunk",
    branches: [branch, "release]candidate"],
    more: true,
  });
});

it("compares the two pinned GitHub refs via their common ancestor and labels incomplete patches", async () => {
  provider();
  const comparison = await compare();
  expect(comparison).toMatchObject({
    branch,
    defaultBranch: "trunk",
    head,
    base,
    mergeBase: ancestor,
    commits: {
      items: [{ id: head, message: "Add draft recovery" }],
      truncated: false,
    },
    files: {
      items: [
        {
          path: "draft.ts",
          partial: false,
          fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
        },
        {
          path: "huge.ts",
          partial: true,
          fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u),
        },
        { path: "screen.png", partial: true },
      ],
      truncated: false,
    },
  });
  expect(comparison.revision).toMatch(/^[a-f0-9]{64}$/u);
});

it("does not compare the default branch or a revision expression", async () => {
  const { fetch } = provider();
  await expect(
    getBranchComparison(grant, credentials, "../other", signal),
  ).rejects.toThrow("Invalid branch");
  expect(fetch).not.toHaveBeenCalled();
  await expect(
    getBranchComparison(grant, credentials, "trunk", signal),
  ).rejects.toThrow("default branch");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("rejects a mismatched pinned base instead of interpreting it as an empty result", async () => {
  const response = data();
  response.base_commit.sha = ancestor;
  provider(response);
  await expect(compare()).rejects.toThrow("unexpected branch comparison");
});

it("still requires a full SHA-1 ref for GitHub", async () => {
  const { refs } = provider();
  refs.head = "a".repeat(64);
  await expect(compare()).rejects.toThrow("unexpected branch comparison");
});
