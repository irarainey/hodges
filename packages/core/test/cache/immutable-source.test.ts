import { expect, it, onTestFinished, vi } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { relatedFileText } from "../../src/diff/file-contents";
import { reviewPatchChars } from "../../src/diff/preview";
import { snapshotChange } from "../../src/diff/snapshot-change";
import { fileLookup } from "../../src/pulls/changed-files";
import { pullContext } from "../../src/pulls/context";
import { readOpenPull } from "../../src/pulls/details";
import { readPullPage } from "../../src/pulls/list/read-page";
import { fileSource, listingStamp } from "../../src/pulls/revision";
import { readPullSnapshot } from "../../src/pulls/snapshots/pull";

const head = "a".repeat(40),
  base = "b".repeat(40);
const signal = new AbortController().signal;
const credentials = { mode: "github", token: "model-token" } as const;
function store() {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => {
    db.close();
    vi.restoreAllMocks();
  });
  return db.scope("one");
}

it("shares an in-flight immutable read between workers and retries an unsuccessful read", async () => {
  const scope = store();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ number: 1 }));
  const ctx = await pullContext(
    { url: "https://github.com/org/repo", auth: "github" },
    credentials,
    1,
    signal,
    undefined,
    scope,
  );
  const cache = ctx.immutable;
  expect.assert(cache);
  const load = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("provider unavailable"))
    .mockResolvedValue("base");
  const read = () => cache.read(head, `merge-base:${base}`, load);
  const failed = await Promise.allSettled([read(), read()]);
  expect(failed.map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect(await Promise.all([read(), read()])).toEqual(["base", "base"]);
  expect(load).toHaveBeenCalledTimes(2);
});

it.each(["github.com", "gitlab.com"])(
  "reuses pinned text on %s only after checking the exact file; unsupported HEAD falls back to GET",
  async (host) => {
    const scope = store();
    const grant = {
      url: `https://${host}/org/repo`,
      auth: "token",
      token: "repo-token",
    } as const;
    const text = "const message = '日本語';\n";
    const methods: string[] = [];
    let status = 200;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/1"))
        return Response.json({ number: 1, iid: 1 });
      expect(url.searchParams.get("ref")).toBe(head);
      expect(decodeURIComponent(url.pathname)).toContain("src/one.ts");
      const method = init?.method ?? "GET";
      methods.push(method);
      return method === "HEAD"
        ? new Response(null, { status })
        : new Response(text);
    });
    async function read() {
      const ctx = await pullContext(
        grant,
        credentials,
        1,
        signal,
        undefined,
        scope,
      );
      return relatedFileText(ctx, "src/one.ts", head, signal);
    }
    expect(await read()).toBe(text);
    expect(await read()).toBe(text);
    status = 405;
    expect(await read()).toBe(text);
    status = 403;
    expect(await read()).toBeUndefined();
    expect(methods).toEqual(["GET", "HEAD", "HEAD", "GET", "HEAD"]);
  },
);

it("reuses the verified full GitHub patch, not just its saved display prefix", async () => {
  const scope = store();
  const grant = { url: "https://github.com/org/repo", auth: "github" } as const;
  const patch = `@@ -0,0 +1 @@\n+${"x".repeat(reviewPatchChars)}tail\n`;
  let files = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "change",
        head: { sha: head },
        base: { sha: base },
      });
    if (pathname.endsWith("/commits"))
      return Response.json([{ sha: head, commit: { message: "new file" } }]);
    if (pathname.endsWith("/files")) {
      files++;
      return Response.json([{ filename: "one.ts", status: "added", patch }]);
    }
    throw new Error("Unexpected provider read");
  });
  const read = () =>
    readPullSnapshot(
      grant,
      credentials,
      1,
      signal,
      reviewPatchChars,
      undefined,
      undefined,
      scope,
    );
  await read();
  const { ctx, entries, details } = await read();
  const change = await snapshotChange(
    { ctx, entry: entries[0], revision: details.revision },
    signal,
    true,
  );
  expect(change).toMatchObject({ kind: "patch", completePatch: patch });
  expect(files).toBe(1);
});

it("refills just missing GitHub evidence pages and verifies the revision before combining them", async () => {
  const scope = store();
  const grant = { url: "https://github.com/org/repo", auth: "github" } as const;
  const filePages: number[] = [];
  const patch = `@@ -0,0 +1 @@\n+${"x".repeat(22_980)}`;
  const selectedPatch = patch + "y".repeat(reviewPatchChars);
  let liveHead = head,
    move = false,
    rename = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/1"))
      return Response.json({
        number: 1,
        title: "Changes",
        head: { sha: liveHead },
        base: { sha: base },
        commits: 1,
        changed_files: 400,
      });
    if (url.pathname.endsWith("/commits"))
      return Response.json([{ sha: liveHead, commit: { message: "Changes" } }]);
    if (!url.pathname.endsWith("/files")) throw new Error("Unexpected read");
    const page = Number(url.searchParams.get("page"));
    filePages.push(page);
    if (move) liveHead = "c".repeat(40);
    return Response.json(
      Array.from({ length: 100 }, (_, i) => ({
        filename: `${rename ? "other" : "file"}-${(page - 1) * 100 + i}`,
        status: "added",
        patch: page === 4 && i === 99 ? selectedPatch : patch,
      })),
      { headers: page < 4 ? { link: '<unused>; rel="next"' } : undefined },
    );
  });
  const read = () =>
    readPullSnapshot(
      grant,
      credentials,
      1,
      signal,
      reviewPatchChars,
      undefined,
      undefined,
      scope,
    );
  const first = await read();
  expect(filePages.splice(0)).toEqual([1, 2, 3, 4]);
  const next = await read();
  expect(next.entries.map((e) => e.file.path)).toEqual(
    first.entries.map((e) => e.file.path),
  );
  expect(next.entries.slice(0, -1).every((e) => e.row.patch === patch)).toBe(
    true,
  );
  expect(next.entries.at(-1)?.row.patch).toBe(
    selectedPatch.slice(0, reviewPatchChars + 1),
  );
  expect(filePages.splice(0)).toEqual([4]);
  const lookup = () =>
    fileLookup(grant, credentials, 1, "file-399", signal, true, scope);
  const selected = await lookup();
  expect((await selected.locate(Infinity)).row.patch).toBe(selectedPatch);
  expect(filePages.splice(0)).toEqual([4]);
  expect(await selected.relatedEntries()).toHaveLength(400);
  expect(filePages.splice(0)).toEqual([]);
  const kind = JSON.stringify([
    "comparison-file-v1",
    1,
    listingStamp(first.ctx, await fileSource(first.ctx)),
  ]);
  scope.delete(grant.url, kind, "file-101");
  const restoreEvicted = async () =>
    (
      await fileLookup(grant, credentials, 1, "file-101", signal, true, scope)
    ).locate();
  await restoreEvicted();
  await restoreEvicted();
  expect(filePages.splice(0)).toEqual([2]);
  rename = true;
  await expect((await lookup()).locate()).rejects.toThrow("PR changed");
  await expect(read()).rejects.toThrow("PR changed");
  rename = false;
  move = true;
  await expect((await lookup()).locate()).rejects.toThrow("PR changed");
  liveHead = head;
  await expect(read()).rejects.toThrow("PR changed");
});

it.each([false, true])(
  "shares Azure's confirmed commit-pair file count across list and status (iterations: %s)",
  async (iterations) => {
    const scope = store();
    const grant = {
      url: "https://dev.azure.com/org/proj/_git/demo",
      auth: "token",
      token: "pat",
    } as const;
    const id = "00000000-0000-0000-0000-000000000001";
    const row = {
      pullRequestId: 1,
      status: "active",
      title: "Change",
      repository: { id },
      supportsIterations: iterations,
      sourceRefName: "refs/heads/topic",
      targetRefName: "refs/heads/main",
      lastMergeSourceCommit: { commitId: iterations ? "c".repeat(40) : head },
      lastMergeTargetCommit: { commitId: iterations ? "d".repeat(40) : base },
    };
    const sizes: string[] = [];
    let denied = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const { pathname, searchParams } = new URL(String(input));
      if (pathname.endsWith("/demo")) return Response.json({ id });
      if (pathname.endsWith("/pullrequests"))
        return Response.json({ value: [row] });
      if (pathname.endsWith("/1")) return Response.json(row);
      if (pathname.endsWith("/iterations"))
        return Response.json({
          value: [
            {
              id: 2,
              sourceRefCommit: { commitId: head },
              commonRefCommit: { commitId: base },
            },
          ],
        });
      if (searchParams.get("diffCommonCommit") === "true") {
        expect(searchParams.get("targetVersion")).toBe(head);
        expect(searchParams.get("baseVersion")).toBe(base);
        const top = searchParams.get("$top");
        expect.assert(top);
        sizes.push(top);
        if (denied) return new Response(null, { status: 403 });
        return Response.json({
          targetCommit: head,
          commonCommit: base,
          changes:
            top === "0" ? [] : [{ changeType: "add", item: { path: "/one" } }],
          allChangesIncluded: true,
        });
      }
      if (pathname.endsWith("/diffs/commits"))
        return Response.json({ aheadCount: 1, behindCount: 0 });
      if (pathname.endsWith(`/commits/${head}`))
        return Response.json({ commitId: head });
      return Response.json({ value: [] });
    });
    const status = () =>
      readOpenPull(grant, credentials, 1, signal, () => undefined, scope);
    expect(
      (await readPullPage(grant, credentials, 1, { signal, cache: scope }))
        .items[0].changedFiles?.count,
    ).toBe(1);
    expect((await status())?.changedFiles?.count).toBe(1);
    denied = true;
    expect((await status())?.changedFiles).toBeUndefined();
    expect(sizes).toEqual(["100", "0", "0"]);
  },
);
