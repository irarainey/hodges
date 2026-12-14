import { expect, it, onTestFinished, vi } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { readFileChange } from "../../src/diff/file-change";
import { reviewPatchChars } from "../../src/diff/preview";
import { snapshotChange } from "../../src/diff/snapshot-change";
import { readCommitSnapshot } from "../../src/pulls/snapshots/commit";
import {
  loadSnapshot,
  readPullDetails,
  readPullSnapshot,
} from "../../src/pulls/snapshots/pull";
import { summariseSelection } from "../../src/review/selection";
import { fixtureScores } from "../fixtures/risk-scores";

const grant = {
  url: "https://gitlab.com/group/sub/project",
  auth: "token",
  token: "repo-token",
} as const;
const creds = { mode: "github", token: "model-token" } as const;
const prefix = "https://gitlab.com/api/v4/projects/group%2Fsub%2Fproject/";
const head = "a".repeat(40);
const base = "b".repeat(40);
const parent = "c".repeat(40);
const mr = {
  iid: 7,
  sha: head,
  title: "Changes",
  changes_count: "1",
  diff_refs: { base_sha: base, head_sha: head },
  target_project_id: 1,
  source_project_id: 77,
  web_url: "https://gitlab.com/other/project/-/merge_requests/7",
};
const signal = new AbortController().signal;
const args = [grant, creds, 7] as const;
const file = {
  old_path: "src/old.ts",
  new_path: "src/new.ts",
  renamed_file: true,
  diff: "@@ -1 +1 @@\n-old\n+new\n",
};

function provider(read: (path: string, url: URL) => Response | undefined) {
  const requests: string[] = [];
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input) => {
      const url = new URL(String(input));
      requests.push(url.href);
      if (!url.href.startsWith(prefix))
        throw new Error("Outside target project");
      const path = url.href.slice(prefix.length).split("?")[0];
      const result = read(path, url);
      if (result) return result;
      if (path === "merge_requests/7") return Response.json(mr);
      if (path === "merge_requests/7/commits") return Response.json([]);
      throw new Error(`Unexpected read: ${path}`);
    });
  onTestFinished(() => spy.mockRestore());
  return requests;
}

it("paginates MR files and commits, preserving rename/delete paths and newest commit first", async () => {
  provider((path, url) => {
    const next = url.searchParams.get("page") === "1";
    const headers = next ? { "x-next-page": "2" } : undefined;
    if (path === "merge_requests/7")
      return Response.json({ ...mr, changes_count: "2" });
    if (path.endsWith("/diffs"))
      return Response.json(
        next
          ? [file]
          : [{ old_path: "gone", new_path: "gone", deleted_file: true }],
        { headers },
      );
    if (path === "repository/commits")
      return Response.json([
        { id: url.searchParams.get("path") === "gone" ? head : parent },
      ]);
    if (path.endsWith("/commits"))
      return Response.json(
        [
          {
            id: next ? parent : head,
            message: next ? "Earlier" : "Later",
            committed_date: `2026-01-0${next ? "1" : "2"}T00:00:00Z`,
          },
        ],
        { headers },
      );
  });
  const details = await readPullDetails(...args, signal);
  expect(details.commits.items.map((row) => row.id)).toEqual([head, parent]);
  expect(details.files).toEqual({
    items: [
      {
        path: file.new_path,
        previousPath: file.old_path,
        status: "renamed",
        lastCommit: parent,
      },
      { path: "gone", status: "removed", lastCommit: head },
    ],
    truncated: false,
  });
});

it("reuses GitLab files and commits only after each page confirms its own validator", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const cache = db.scope("signed-in");
  let denied: "diffs" | "commits" | undefined;
  const conditions: (string | null)[] = [];
  const commits: (string | null)[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/commits")) {
      const condition = new Headers(init?.headers).get("If-None-Match");
      commits.push(condition);
      if (denied === "commits") return new Response(null, { status: 403 });
      return condition === '"commits"'
        ? new Response(null, { status: 304 })
        : Response.json(
            [{ id: head, message: "Change", author_email: "not-retained" }],
            { headers: { etag: '"commits"' } },
          );
    }
    if (path.endsWith("/7")) return Response.json(mr);
    if (!path.endsWith("/diffs")) throw Error("Unexpected read");
    const condition = new Headers(init?.headers).get("If-None-Match");
    conditions.push(condition);
    if (denied === "diffs") return new Response(null, { status: 403 });
    return condition
      ? new Response(null, { status: 304 })
      : Response.json(
          [
            {
              ...file,
              diff: "+shifted-private-patch",
              private_link: "not-retained",
            },
          ],
          {
            headers: { etag: '"diffs"' },
          },
        );
  });
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
  const open = () =>
    loadSnapshot(
      ...args,
      signal,
      reviewPatchChars,
      undefined,
      undefined,
      cache,
    );
  const first = await open();
  expect((await open()).details).toEqual(first.details);
  expect(conditions).toEqual([null, '"diffs"']);
  expect(commits).toEqual([null, '"commits"']);
  expect(first.details.commits.items).toEqual([
    { id: head, message: "Change" },
  ]);
  expect(
    JSON.stringify(cache.values(grant.url, "mr-commit-page")),
  ).not.toContain("not-retained");
  const evidence = JSON.stringify(cache.values(grant.url, "mr-diff-page-v3"));
  expect(evidence).not.toContain("shifted-private-patch");
  expect(cache.values(grant.url, "verified-patch-body-v1")).toEqual([
    "+shifted-private-patch",
  ]);
  expect(evidence).not.toContain("not-retained");
  denied = "diffs";
  await expect(open()).rejects.toThrow("HTTP 403");
  denied = "commits";
  await expect(open()).rejects.toThrow("HTTP 403");
});

it("revalidates large MR listings even if patch bodies were evicted, but never reviews metadata alone", async () => {
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("signed-in");
  const diff = `@@ -1 +1 @@\n-old\n+${"n".repeat(600_000)}\n`;
  const conditions: (string | null)[] = [];
  const etag = '"large"';
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/7")) return Response.json(mr);
      if (url.pathname.endsWith("/commits"))
        return Response.json([{ id: head, message: "Change" }]);
      if (!url.pathname.endsWith("/diffs")) throw new Error("Unexpected read");
      const condition = new Headers(init?.headers).get("If-None-Match");
      conditions.push(condition);
      return condition === etag
        ? new Response(null, { status: 304 })
        : Response.json([{ ...file, diff }], { headers: { etag } });
    });
  onTestFinished(() => spy.mockRestore());
  const open = () =>
    loadSnapshot(
      ...args,
      signal,
      reviewPatchChars,
      undefined,
      undefined,
      scope,
    );
  const read = () =>
    readPullSnapshot(
      ...args,
      signal,
      reviewPatchChars,
      undefined,
      undefined,
      scope,
    );
  const first = await open();
  expect((await open()).details.files).toEqual(first.details.files);
  expect((await read()).entries[0].row.patch).toBe(
    diff.slice(0, reviewPatchChars + 1),
  );
  const [
    {
      value: { bodyKeys },
    },
  ] = scope.values<{ value: { bodyKeys: string[] } }>(
    grant.url,
    "mr-diff-page-v3",
  );
  expect(scope.get(grant.url, "verified-patch-body-v1", bodyKeys[0])).toBe(
    diff,
  );
  scope.delete(grant.url, "verified-patch-body-v1", bodyKeys[0]);
  expect((await open()).details.files).toEqual(first.details.files);
  expect((await read()).entries[0].row.patch).toBe(
    diff.slice(0, reviewPatchChars + 1),
  );
  expect(conditions).toEqual([null, etag, etag, etag, null]);
});

it("shows a capped file listing but does not permit a whole-MR review of it", async () => {
  provider((path) => {
    if (path === "merge_requests/7")
      return Response.json({ ...mr, changes_count: "1000+" });
    if (path.endsWith("/diffs")) return Response.json([file]);
  });
  expect((await readPullDetails(...args, signal)).files.truncated).toBe(true);
  await expect(
    readPullSnapshot(...args, signal, reviewPatchChars),
  ).rejects.toThrow("complete merge request listing");
});

it.each(["file", "commit"])(
  "attributes the %s snapshot, file content, and final revision check separately",
  async (kind) => {
    const reads = provider((path) => {
      if (path.endsWith("/diffs") || path.endsWith("/diff"))
        return Response.json([file]);
      if (path === `repository/commits/${head}`)
        return Response.json({
          id: head,
          parent_ids: [parent],
          message: "Selected",
          stats: { additions: 1, deletions: 1 },
        });
      if (path.endsWith("/raw")) return new Response("new\n");
    });
    const preview = await readFileChange(...args, file.new_path, signal);
    expect.assert(preview.kind === "patch");
    reads.length = 0;
    const metrics = vi.fn();
    const report = {
      level: "ok",
      scores: fixtureScores(0),
      summary: "Done.",
    } as const;
    await summariseSelection(
      {
        summarisePull: async () => report,
        summariseFile: async () => ({ ...report, findings: [] }),
      },
      {
        grant,
        credentials: creds,
        number: 7,
        signal,
        ...(kind === "file"
          ? {
              selection: {
                path: file.new_path,
                fingerprint: preview.fingerprint,
              },
            }
          : { commit: head }),
        execution: { metrics },
      },
    );
    expect(metrics).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceReads: reads.length,
        snapshotReads: reads.length - 2,
        fileEvidenceReads: 1,
        freshnessReads: 1,
      }),
    );
  },
);

it("binds display and review to the same full diff, and rejects a changed tail on page refill", async () => {
  const long = `@@ -0,0 +1 @@\n+${"a".repeat(30_000)}\n`;
  let diff = long;
  provider((path) => {
    if (path.endsWith("/diffs"))
      return Response.json([
        {
          ...file,
          old_path: file.new_path,
          new_file: true,
          renamed_file: false,
          diff,
        },
      ]);
  });
  const preview = await readFileChange(...args, file.new_path, signal);
  const {
    ctx,
    details,
    entries: [entry],
  } = await readPullSnapshot(...args, signal, reviewPatchChars);
  const selection = { ctx, entry, revision: details.revision };
  const review = await snapshotChange(selection, signal, true);
  expect(preview).toMatchObject({
    kind: "patch",
    partial: true,
    commits: { before: base, after: head },
    fingerprint: review.kind === "patch" && review.fingerprint,
  });
  expect(review.completePatch).toBe(long);
  diff = `${long.slice(0, -2)}b\n`;
  await expect(snapshotChange(selection, signal, true)).rejects.toThrow(
    "diff changed",
  );
});

it.each([
  { collapsed: true, diff: file.diff },
  { too_large: true, diff: file.diff },
  { diff: "@@ -1,2 +1,2 @@\n-old\n+new\n" },
])(
  "reconstructs omitted or incomplete fork diffs from pinned target-project versions",
  async (row) => {
    const requests = provider((path, url) => {
      if (path.endsWith("/diffs")) return Response.json([{ ...file, ...row }]);
      if (
        path === "repository/files/src%2Fold.ts/raw" &&
        url.searchParams.get("ref") === base
      )
        return new Response("original\n");
      if (
        path === "repository/files/src%2Fnew.ts/raw" &&
        url.searchParams.get("ref") === head
      )
        return new Response("updated\n");
    });
    const change = await readFileChange(...args, file.new_path, signal);
    expect(change).toMatchObject({
      kind: "patch",
      patch: expect.stringContaining("-original\n+updated"),
    });
    expect(requests.every((url) => url.startsWith(prefix))).toBe(true);
  },
);

it("never substitutes a fork URL or a partial provider patch for a forbidden version", async () => {
  const requests = provider((path) => {
    if (path.endsWith("/diffs"))
      return Response.json([{ ...file, too_large: true }]);
    if (path.endsWith("/raw")) return new Response(null, { status: 403 });
  });

  expect(await readFileChange(...args, file.new_path, signal)).toMatchObject({
    kind: "unavailable",
  });
  expect(requests.every((url) => url.startsWith(prefix))).toBe(true);
});

it.each([false, true])(
  "rates a mixed MR only when its content-preserving rename can be verified (readable: %s)",
  async (readable) => {
    provider((path, url) => {
      if (path === "merge_requests/7")
        return Response.json({ ...mr, changes_count: "2" });
      if (path.endsWith("/diffs"))
        return Response.json([
          {
            old_path: "ready.ts",
            new_path: "ready.ts",
            new_file: true,
            diff: "@@ -0,0 +1 @@\n+added\n",
          },
          { ...file, diff: "", a_mode: "100644", b_mode: "100755" },
        ]);
      if (
        (path === "repository/files/src%2Fold.ts/raw" &&
          url.searchParams.get("ref") === base) ||
        (path === "repository/files/src%2Fnew.ts/raw" &&
          url.searchParams.get("ref") === head)
      )
        return readable
          ? new Response("unchanged\n")
          : new Response(null, { status: 403 });
    });
    const report = {
      level: "ok" as const,
      scores: fixtureScores(0),
      summary: "Updates the project.",
    };
    const engine = {
      summariseFile: vi.fn(async () => ({ ...report, findings: [] })),
      summarisePull: vi.fn(async () => report),
    };
    const review = () =>
      summariseSelection(engine, {
        grant,
        credentials: creds,
        number: 7,
        signal,
      });
    if (!readable) {
      await expect(review()).rejects.toThrow("No overall rating");
      expect(engine.summariseFile).toHaveBeenCalledOnce();
      expect(engine.summarisePull).not.toHaveBeenCalled();
      return;
    }
    const metadata =
      "old mode 100644\nnew mode 100755\nsimilarity index 100%\nrename from src/old.ts\nrename to src/new.ts";
    const preview = await readFileChange(...args, file.new_path, signal);
    expect(preview).toMatchObject({ kind: "patch", patch: metadata });
    await expect(review()).resolves.toMatchObject({
      level: "ok",
      coverage: { listed: 2, reviewed: 2 },
    });
    expect(engine.summariseFile.mock.calls).toContainEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: file.new_path,
          patch: metadata,
          contentsDiff: true,
          fingerprint: preview.kind === "patch" && preview.fingerprint,
        }),
      ]),
    );
    expect(engine.summarisePull).toHaveBeenCalledOnce();
  },
);

it("verifies large binary renames from the full byte streams, not a matching prefix", async () => {
  const bytes = new Uint8Array(4 * 1024 * 1024 + 1);
  let different = false,
    partial = false;
  provider((path) => {
    if (path.endsWith("/diffs")) return Response.json([{ ...file, diff: "" }]);
    if (path.endsWith("/raw")) {
      if (partial) return new Response("prefix", { status: 206 });
      bytes[bytes.length - 1] = Number(different && path.includes("new.ts"));
      return new Response(bytes);
    }
  });
  const read = () => readFileChange(...args, file.new_path, signal);
  await expect(read()).resolves.toMatchObject({
    kind: "patch",
    patch: expect.stringContaining("similarity index 100%"),
  });
  different = true;
  await expect(read()).resolves.toMatchObject({ kind: "unavailable" });
  partial = true;
  await expect(read()).resolves.toMatchObject({ kind: "unavailable" });
});

it("rejects an MR preview when the head moves during the paginated read", async () => {
  let moved = false;
  provider((path) => {
    if (path === "merge_requests/7" && moved)
      return Response.json({
        ...mr,
        sha: parent,
        diff_refs: { base_sha: base, head_sha: parent },
      });
    if (path.endsWith("/diffs")) {
      moved = true;
      return Response.json([file]);
    }
  });
  await expect(readFileChange(...args, file.new_path, signal)).rejects.toThrow(
    "changed during this read",
  );
});

it("requires MR membership and compares a merge commit to its first parent, not the MR base", async () => {
  const selected = "d".repeat(40);
  const requests = provider((path, url) => {
    if (path === "merge_requests/7/commits")
      return Response.json([{ id: selected, message: "Selected" }]);
    if (path === `repository/commits/${selected}`)
      return Response.json({
        id: selected,
        parent_ids: [parent, base],
        message: "Merge",
        stats: { additions: 1, deletions: 1 },
      });
    if (path === `repository/commits/${selected}/diff`)
      return Response.json([{ ...file, diff: "" }]);
    if (path.endsWith("/raw") && url.searchParams.get("ref") === parent)
      return new Response("parent version\n");
    if (path.endsWith("/raw") && url.searchParams.get("ref") === selected)
      return new Response("merge version\n");
  });
  await expect(
    readCommitSnapshot(...args, "e".repeat(40), signal),
  ).rejects.toThrow("not listed");
  expect(requests.some((url) => url.includes("/repository/commits/"))).toBe(
    false,
  );
  const {
    ctx,
    entries: [entry],
    details,
    verifyHead,
  } = await readCommitSnapshot(...args, selected, signal);
  const change = await snapshotChange(
    { ctx, entry, revision: details.revision },
    signal,
    true,
  );
  expect(change).toMatchObject({
    kind: "patch",
    contentsDiff: true,
    patch: expect.stringContaining("-parent version\n+merge version"),
  });
  await verifyHead();
});

it("compares a root commit against an empty base and rejects inconsistent commit statistics", async () => {
  let diff = "";
  const requests = provider((path, url) => {
    if (path === `repository/commits/${head}`)
      return Response.json({
        id: head,
        parent_ids: [],
        message: "Initial",
        stats: { additions: 2, deletions: 0 },
      });
    if (path === `repository/commits/${head}/diff`)
      return Response.json([
        { old_path: "file", new_path: "file", new_file: true, diff },
      ]);
    if (
      path === "repository/files/file/raw" &&
      url.searchParams.get("ref") === head
    )
      return new Response("first\nsecond\n");
  });
  const {
    ctx,
    entries: [entry],
  } = await readCommitSnapshot(...args, head, signal);
  expect(
    await snapshotChange({ ctx, entry, revision: head }, signal, true),
  ).toMatchObject({
    kind: "patch",
    patch: expect.stringContaining("+first\n+second"),
  });
  expect(requests.filter((url) => url.includes("/raw?"))).toHaveLength(1);
  diff = "@@ -0,0 +1 @@\n+first\n";
  await expect(readCommitSnapshot(...args, head, signal)).rejects.toThrow(
    "complete commit file listing",
  );
});

it("does not reuse the fingerprint for the same hunk after a push", async () => {
  let sha = head;
  provider((path) => {
    if (path === "merge_requests/7")
      return Response.json({
        ...mr,
        sha,
        diff_refs: { base_sha: base, head_sha: sha },
      });
    if (path.endsWith("/diffs")) return Response.json([file]);
  });
  const open = async () => {
    const change = await readFileChange(...args, file.new_path, signal);
    if (change.kind !== "patch") throw new Error("Missing patch");
    return change.fingerprint;
  };
  const first = await open();
  sha = parent;
  expect(await open()).not.toBe(first);
});
