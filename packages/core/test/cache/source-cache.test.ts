import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { readFileChange } from "../../src/diff/file-change";
import { selectedFile } from "../../src/pulls/changed-files";
import {
  PreparedPulls,
  readPullSnapshot,
  reviewPatchChars,
} from "../../src/pulls/details";
import { readPullPage } from "../../src/pulls/list/read-page";

const credentials = { mode: "github", token: "not-persisted" } as const;
const grant = {
  auth: "github",
  url: "https://github.com/example/cache",
} as const;
const signal = new AbortController().signal;
const sha = (value: string) => value.repeat(40);
afterEach(() => vi.restoreAllMocks());

it("reopens authorized details and previews from disk, without restoring a review ticket", async () => {
  const path = resolve(`.source-cache-test-${randomUUID()}.sqlite`);
  let db = new SqliteStore(path);
  try {
    let scope = db.scope("signed-in");
    let head = sha("a"),
      base = sha("b"),
      comments = 1,
      wording = "",
      target = "main",
      denied = false;
    const reads: string[] = [];
    let unchanged = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
      const route = new URL(String(address)).pathname.split("/").at(-1) ?? "";
      reads.push(route);
      if (denied) return new Response(null, { status: 403 });
      if (route === "1") {
        const etag = `"${[head, base, comments, wording.length, target].join("-")}"`;
        if (new Headers(init?.headers).get("If-None-Match") === etag) {
          unchanged++;
          return new Response(null, { status: 304, headers: { etag } });
        }
        return Response.json(
          {
            number: 1,
            title: "Change",
            body: wording,
            updated_at: new Date(
              Date.UTC(2026, 2, 1, 0, 0, comments),
            ).toISOString(),
            comments,
            review_comments: 0,
            head: { sha: head },
            base: {
              sha: base,
              ref: target,
              repo: { id: 42, private_link: "not-retained" },
            },
            user: { id: 21, private_profile: "not-retained" },
          },
          { headers: { etag } },
        );
      }
      if (route === "files") {
        // A comment lands during the cold listing, without changing its source.
        if (comments === 1) comments++;
        return Response.json([
          { filename: "one", status: "added", patch: `+${base}` },
        ]);
      }
      if (route === "commits")
        return Response.json([{ sha: head, commit: { message: "A change" } }]);
      if (route === "user") return Response.json({ id: 21 });
      if (route === "reviews") return Response.json([]);
      throw Error("Unexpected provider read");
    });
    const open = () =>
      new PreparedPulls(scope).open(grant, credentials, 1, signal);
    const preview = () =>
      readFileChange(grant, credentials, 1, "one", signal, scope);
    const first = await open();
    expect(first.snapshot).toBeTruthy();
    expect(first.feedback.hasComments).toBe(true);
    reads.length = 0;
    const change = await preview();
    expect(reads).toEqual(["1"]); // The verified listing already supplied the patch.
    expect(change).toMatchObject({ kind: "patch", patch: `+${base}` });
    db.close();
    db = new SqliteStore(path);
    scope = db.scope("signed-in");
    unchanged = 0;
    const reopened = await open();
    expect(unchanged).toBe(1);
    expect(reopened.details).toEqual(first.details);
    expect(reopened.feedback.authoredByMe).toBe(true);
    expect(reopened.feedback.commentCount).toBe(2);
    reads.length = 0;
    comments = 0;
    expect(await open()).toEqual({
      details: first.details,
      feedback: {
        authoredByMe: true,
        hasComments: false,
        commentCount: 0,
        approvedByMe: false,
        approvalCount: 0,
      },
    });
    expect(await preview()).toEqual(change);
    expect(reads).toEqual(["1", "user", "reviews", "1"]);
    reads.length = 0;
    wording = "The description has changed, not the commits.";
    const edited = await open();
    expect(edited.details.description).toBe(wording);
    expect(edited.details.queueStamp).not.toBe(first.details.queueStamp);
    expect(edited.details.files).toEqual(first.details.files);
    expect(edited.snapshot).toBeUndefined();
    expect(reads).toEqual(["1", "user", "reviews"]);
    target = "release";
    reads.length = 0;
    await open();
    expect(reads).toContain("files");
    expect(
      JSON.stringify([
        ...scope.values(grant.url, "pr-details-v4"),
        ...scope.values(grant.url, "file-preview-v3"),
        ...scope.values(grant.url, "pr-display-metadata"),
      ]),
    ).not.toMatch(/not-persisted|not-retained|snapshot|Authorization/);
    denied = true;
    await expect(open()).rejects.toThrow(/denied/i);
    await expect(preview()).rejects.toThrow(/denied/i);
    denied = false;
    base = sha("c");
    expect(await preview()).toMatchObject({ kind: "patch", patch: `+${base}` });
    head = sha("d");
    const refreshed = await open();
    expect(refreshed.details.commits.items[0].id).toBe(head);
    expect(refreshed.details.revision).toBe(JSON.stringify([head, base]));
  } finally {
    db.close();
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(path + suffix, { force: true });
  }
});

it.each([false, true])(
  "does not cache listings or commit paths from a moving PR (oversized: %s)",
  async (oversized) => {
    const db = new SqliteStore(":memory:");
    try {
      const controller = new AbortController();
      let head = sha("a"),
        action: "move" | "abort" | undefined = "move";
      vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
        const { pathname, searchParams } = new URL(String(address));
        if (pathname.endsWith("/1"))
          return Response.json({
            number: 1,
            title: "Change",
            head: { sha: head },
            base: { sha: sha("b") },
          });
        if (pathname.endsWith("/commits"))
          return Response.json([
            {
              sha: head,
              parents: [{ sha: sha("b") }],
              commit: { message: oversized ? "x".repeat(2_000_000) : "x" },
            },
          ]);
        if (pathname.endsWith("/files")) {
          if (action === "abort") controller.abort();
          if (searchParams.get("page") === "1")
            return Response.json([{ filename: "one", status: "added" }], {
              headers: { link: '<unused>; rel="next"' },
            });
          if (action === "move") head = sha("c");
          return Response.json([
            { filename: "two", status: "added", patch: "+x" },
          ]);
        }
        return Response.json([]);
      });
      const scope = db.scope("signed-in");
      const prepared = new PreparedPulls(scope);
      await expect(
        prepared.open(grant, credentials, 1, signal),
      ).rejects.toThrow("PR changed");
      action = "abort";
      await expect(
        readFileChange(grant, credentials, 1, "one", controller.signal, scope),
      ).rejects.toThrow();
      expect(scope.values(grant.url, "pr-details-v4")).toEqual([]);
      expect(scope.history(grant.url, '["commit-paths-v1",')).toEqual([]);
      expect(scope.values(grant.url, "file-preview-v3")).toEqual([]);
    } finally {
      db.close();
    }
  },
);

it.each(["files", "commits"] as const)(
  "retries a short GitHub %s listing without repeatedly requesting results beyond the provider cap",
  async (short) => {
    const db = new SqliteStore(":memory:");
    try {
      const prepared = new PreparedPulls(db.scope("signed-in"));
      let caughtUp = false,
        reads = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
        const url = new URL(String(address));
        const route = url.pathname.split("/").at(-1);
        if (route === "1")
          return Response.json({
            number: 1,
            title: "Changes",
            head: { sha: sha("a") },
            base: { sha: sha("b") },
            changed_files: 2,
            commits: 251,
          });
        if (url.pathname.endsWith("/1/commits")) {
          reads++;
          const total = short === "commits" && !caughtUp ? 1 : 250;
          const start = (Number(url.searchParams.get("page")) - 1) * 100;
          const count = Math.min(100, total - start);
          return Response.json(
            Array.from({ length: count }, (_, i) => ({
              sha: (start + i).toString(16).padStart(40, "0"),
              commit: { message: "Change" },
            })),
            start + count < total
              ? { headers: { link: '<unused>; rel="next"' } }
              : undefined,
          );
        }
        if (route === "files") {
          reads++;
          const names =
            short === "files" && !caughtUp ? ["one"] : ["one", "two"];
          return Response.json(
            names.map((filename) => ({ filename, status: "added" })),
          );
        }
        return Response.json([]);
      });
      const open = async () =>
        (await prepared.open(grant, credentials, 1, signal)).details;
      const first = await open();
      expect(first[short].items).toHaveLength(1);
      expect(first[short].truncated).toBe(true);
      caughtUp = true;
      const refreshed = await open();
      expect(refreshed.files).toMatchObject({
        items: [{ path: "one" }, { path: "two" }],
        truncated: false,
      });
      expect(refreshed.commits.items).toHaveLength(250);
      expect(refreshed.commits.truncated).toBe(true);
      reads = 0;
      expect(await open()).toEqual(refreshed);
      expect(reads).toBe(0);
    } finally {
      db.close();
    }
  },
);

it.each(["files", "commits"] as const)(
  "discards a prepared review when the live GitHub %s count drops",
  async (shrinking) => {
    const db = new SqliteStore(":memory:");
    const scope = db.scope("signed-in");
    const prepared = new PreparedPulls(scope);
    try {
      let total = 2;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
        const path = new URL(String(address)).pathname;
        const files = shrinking === "files" ? total : 1;
        const commits = shrinking === "commits" ? total : 1;
        if (path.endsWith("/1"))
          return Response.json({
            number: 1,
            title: "Changes",
            head: { sha: sha("a") },
            base: { sha: sha("b") },
            commits,
            changed_files: files,
          });
        if (path.endsWith("/1/commits"))
          return Response.json(
            [sha("a"), sha("c")]
              .slice(0, commits)
              .map((sha) => ({ sha, commit: { message: "Change" } })),
          );
        if (path.endsWith("/1/files"))
          return Response.json(
            ["one", "two"].slice(0, files).map((filename) => ({
              filename,
              status: "added",
              patch: "+line",
            })),
          );
        return Response.json([]);
      });
      const opened = await prepared.open(grant, credentials, 1, signal);
      expect(opened.details[shrinking].items).toHaveLength(2);
      const ticket = prepared.take(grant.url, 1, opened.snapshot);
      expect(ticket).toBeDefined();
      total = 1;
      const read = await readPullSnapshot(
        grant,
        credentials,
        1,
        signal,
        reviewPatchChars,
        ticket,
        undefined,
        scope,
      );
      expect(read.entries.map(({ file }) => file.path)).toEqual(["one"]);
      expect(read.details.commits.items.map(({ id }) => id)).toEqual([
        sha("a"),
      ]);
    } finally {
      prepared.clear();
      db.close();
    }
  },
);

it("rejects repeated GitHub paths across pages and replaces duplicate listings saved by older builds", async () => {
  const db = new SqliteStore(":memory:");
  const scope = db.scope("signed-in");
  const prepared = new PreparedPulls(scope);
  try {
    let repeated = true,
      filePages = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const { pathname, searchParams } = new URL(String(address));
      if (pathname.endsWith("/1"))
        return Response.json({
          number: 1,
          title: "Changes",
          head: { sha: sha("a") },
          base: { sha: sha("b") },
          changed_files: 2,
          commits: 1,
        });
      if (pathname.endsWith("/1/commits"))
        return Response.json([
          { sha: sha("a"), commit: { message: "Change" } },
        ]);
      if (pathname.endsWith("/files")) {
        filePages++;
        const first = searchParams.get("page") === "1";
        const filename = first || repeated ? "one.ts" : "two.ts";
        return Response.json(
          [{ filename, status: "added", patch: `+${filename}` }],
          first ? { headers: { link: '<unused>; rel="next"' } } : undefined,
        );
      }
      return Response.json([]);
    });
    const open = () => prepared.open(grant, credentials, 1, signal);
    await expect(open()).rejects.toThrow("repeated a file");
    expect(scope.has(grant.url, "pr-details-v4", "1")).toBe(false);
    repeated = false;
    const valid = await open();
    const ticket = prepared.take(grant.url, 1, valid.snapshot);
    const saved = scope.get<{ details: typeof valid.details }>(
      grant.url,
      "pr-details-v4",
      "1",
    );
    expect.assert(saved && ticket);
    const duplicate = [
      valid.details.files.items[0],
      valid.details.files.items[0],
    ];
    saved.details.files.items = duplicate;
    ticket.details.files.items = duplicate;
    scope.set(grant.url, "pr-details-v4", "1", saved);
    filePages = 0;
    const read = await readPullSnapshot(
      grant,
      credentials,
      1,
      signal,
      reviewPatchChars,
      ticket,
      undefined,
      scope,
    );
    expect(read.entries.map((entry) => entry.file.path)).toEqual([
      "one.ts",
      "two.ts",
    ]);
    expect(filePages).toBe(2);
    expect((await open()).details.files).toEqual(valid.details.files);
    expect(filePages).toBe(2);
  } finally {
    prepared.clear();
    db.close();
  }
});

it("rejects overlong GitHub listings and does not serve orphaned previews or review evidence after a correction", async () => {
  const db = new SqliteStore(":memory:");
  const scope = db.scope("signed-in");
  const prepared = new PreparedPulls(scope);
  try {
    let names = ["removed.ts", "current.ts"];
    let fileReads = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const { pathname } = new URL(String(address));
      if (pathname.endsWith("/1"))
        return Response.json({
          number: 1,
          title: "Changes",
          head: { sha: sha("a") },
          base: { sha: sha("b") },
          commits: 1,
          changed_files: 1,
        });
      if (pathname.endsWith("/1/commits"))
        return Response.json([
          { sha: sha("a"), commit: { message: "Change" } },
        ]);
      if (pathname.endsWith("/1/files")) {
        fileReads++;
        return Response.json(
          names.map((filename) => ({
            filename,
            status: "added",
            patch: `+${filename}`,
          })),
        );
      }
      return Response.json([]);
    });
    const open = () => prepared.open(grant, credentials, 1, signal);
    await expect(open()).rejects.toThrow("more files or commits");
    await expect(
      selectedFile(grant, credentials, 1, "removed.ts", signal, scope),
    ).rejects.toThrow("more files or commits");
    names = ["removed.ts"];
    const first = await open();
    const ticket = prepared.take(grant.url, 1, first.snapshot);
    expect(ticket).toBeDefined();
    // The verified patch and preview can outlive their display list in SQLite.
    scope.delete(grant.url, "pr-details-v4", "1");
    names = ["current.ts"];
    expect((await open()).details.files.items.map((f) => f.path)).toEqual(
      names,
    );
    const before = fileReads;
    const reviewed = await readPullSnapshot(
      grant,
      credentials,
      1,
      signal,
      reviewPatchChars,
      ticket,
      undefined,
      scope,
    );
    expect(reviewed.entries.map((e) => e.file.path)).toEqual(names);
    await expect(
      readFileChange(grant, credentials, 1, "removed.ts", signal, scope),
    ).rejects.toThrow("not listed");
    await expect(
      selectedFile(grant, credentials, 1, "removed.ts", signal, scope),
    ).rejects.toThrow("not listed");
    expect(
      (await selectedFile(grant, credentials, 1, "current.ts", signal, scope))
        .entry.row.patch,
    ).toBe("+current.ts");
    expect(fileReads).toBe(before);
  } finally {
    prepared.clear();
    db.close();
  }
});

it("checks Azure's latest iteration and item permissions before using a stored preview", async () => {
  const db = new SqliteStore(":memory:");
  try {
    const azure = {
      url: "https://dev.azure.com/acme/proj/_git/demo",
      auth: "token",
      token: "pat",
    } as const;
    const id = "00000000-0000-0000-0000-000000000001";
    let base = sha("a"),
      contentReads = 0,
      metadataReads = 0,
      denied = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address) => {
      const url = new URL(String(address));
      const route = url.pathname.split("/").at(-1);
      if (route === "demo") return Response.json({ id });
      if (route === "1")
        return Response.json({
          pullRequestId: 1,
          title: "Change",
          repository: { id },
          lastMergeSourceCommit: { commitId: sha("c") },
          lastMergeTargetCommit: { commitId: sha("b") },
        });
      if (route === "iterations")
        return Response.json({
          value: [
            {
              id: 2,
              commonRefCommit: { commitId: base },
              sourceRefCommit: { commitId: sha("c") },
            },
          ],
        });
      if (route === "changes")
        return Response.json({
          changeEntries: [{ changeType: "edit", item: { path: "/one" } }],
        });
      if (route === "items") {
        if (denied) return new Response(null, { status: 403 });
        if (url.searchParams.get("includeContent") === "true") {
          contentReads++;
          return Response.json({
            content: url.searchParams.get("versionDescriptor.version"),
          });
        }
        metadataReads++;
        return Response.json({ objectId: sha("d") });
      }
      throw Error("Unexpected provider read");
    });
    const preview = () =>
      readFileChange(
        azure,
        credentials,
        1,
        "/one",
        signal,
        db.scope("signed-in"),
      );
    const first = await preview();
    expect(first).toMatchObject({ commits: { before: base, after: sha("c") } });
    expect(await preview()).toEqual(first);
    expect([contentReads, metadataReads]).toEqual([2, 2]);
    denied = true;
    await expect(preview()).rejects.toMatchObject({ status: 403 });
    denied = false;
    base = sha("e");
    expect(await preview()).not.toEqual(first);
    expect(contentReads).toBe(3); // Only the new base needs a body; the head item is unchanged.
  } finally {
    db.close();
  }
});

it("refreshes personal approvals and counts even when Azure returns an unchanged PR list", async () => {
  const db = new SqliteStore(":memory:");
  try {
    const azure = {
      url: "https://dev.azure.com/acme/proj/_git/demo",
      auth: "token",
      token: "pat",
    } as const;
    const id = "00000000-0000-0000-0000-000000000001";
    let reused = false,
      vote = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
      const route = new URL(String(address)).pathname.split("/").at(-1);
      if (route === "demo") return Response.json({ id });
      if (route === "connectionData")
        return Response.json({ authenticatedUser: { id: "viewer" } });
      if (route === "reviewers")
        return Response.json({
          value: [
            { id: "VIEWER", vote },
            { id: "viewer", vote },
            { id: "peer", vote: 10 },
          ],
        });
      if (route === "threads") return Response.json({ value: [] });
      if (route === "commits")
        return Response.json({ aheadCount: 1, behindCount: 0 });
      if (route !== "pullrequests") throw Error("Unexpected provider read");
      if (new Headers(init?.headers).get("if-none-match") === '"page"') {
        reused = true;
        return new Response(null, { status: 304 });
      }
      return Response.json(
        {
          value: [
            {
              pullRequestId: 7,
              title: "PR",
              sourceRefName: "refs/heads/topic",
              targetRefName: "refs/heads/main",
              reviewers: [],
            },
          ],
        },
        { headers: { etag: '"page"' } },
      );
    });
    const page = () =>
      readPullPage(azure, credentials, 1, {
        cache: db.scope("signed-in"),
        signal,
      });
    const unapproved = { approvedByMe: false, approvalCount: 1 };
    expect((await page()).items[0]).toMatchObject(unapproved);
    vote = 10;
    expect((await page()).items[0]).toMatchObject({
      approvedByMe: true,
      approvalCount: 2,
    });
    expect(reused).toBe(true);
    vote = 0;
    expect((await page()).items[0]).toMatchObject(unapproved);
  } finally {
    db.close();
  }
});

it("reuses only proven queue counts after rechecking list and Contents access", async () => {
  const db = new SqliteStore(":memory:");
  try {
    const scope = db.scope("signed-in");
    let denyContents = false,
      secondHead = sha("b");
    let bodies = 0;
    let conditionals = 0;
    const tagged = (value: unknown, tag: string, condition: string | null) => {
      const etag = `W/"${tag}"`;
      if (condition === etag) {
        conditionals++;
        return new Response(null, { status: 304 });
      }
      bodies++;
      return Response.json(value, {
        headers: { etag, link: '<opaque>; rel="next"' },
      });
    };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (address, init) => {
      const url = new URL(String(address));
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${credentials.token}`);
      const condition = headers.get("if-none-match");
      if (url.pathname.endsWith("/pulls"))
        return tagged(
          [sha("a"), secondHead].map((head, i) => ({
            number: i + 1,
            title: `PR ${i + 1}`,
            head: { sha: head, ref: "topic", repo: { id: 123 } },
            base: { sha: sha("c"), ref: "main", repo: { id: 123 } },
          })),
          secondHead,
          condition,
        );
      if (url.pathname.includes("/compare/")) {
        return denyContents && url.pathname.endsWith(secondHead)
          ? new Response(null, { status: 403 })
          : tagged({ ahead_by: 2, behind_by: 1 }, "count", condition);
      }
      return Response.json([]);
    });
    const page = () =>
      readPullPage(grant, credentials, 1, { cache: scope, signal });
    const first = await page();
    expect(bodies).toBe(3);
    expect(first.more).toBe(true);
    expect(await page()).toEqual(first);
    expect(bodies).toBe(3);
    expect(conditionals).toBe(3);
    secondHead = sha("d");
    await page();
    expect(bodies).toBe(5);
    denyContents = true;
    const denied = await page();
    expect(denied.items[0].comparison).toEqual({ ahead: 2, behind: 1 });
    expect(denied.items[1].comparison?.unavailable).toBeTruthy();
  } finally {
    db.close();
  }
});

it("does not use an unsolicited or contradictory 304 as evidence", async () => {
  const db = new SqliteStore(":memory:");
  try {
    const scope = db.scope("signed-in");
    const page = () =>
      readPullPage(grant, credentials, 1, { cache: scope, signal });
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(
        Response.json([], {
          headers: { etag: '"old"', link: '<opaque>; rel="next"' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, { status: 304, headers: { etag: '"different"' } }),
      )
      .mockResolvedValueOnce(Response.json([]));
    await expect(page()).rejects.toThrow("HTTP 304");
    expect((await page()).more).toBe(true);
    expect((await page()).more).toBe(false);
    expect(
      fetcher.mock.calls.map(([, init]) =>
        new Headers(init?.headers).get("if-none-match"),
      ),
    ).toEqual([null, null, '"old"', null]);
  } finally {
    db.close();
  }
});
