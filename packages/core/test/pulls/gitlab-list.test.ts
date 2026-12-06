import { afterEach, expect, it, vi } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { pullContext } from "../../src/pulls/context";
import { readOpenPull } from "../../src/pulls/details";
import { queueStamp } from "../../src/pulls/list/item";
import { readPullPage } from "../../src/pulls/list/read-page";
import { sameComparison } from "../../src/pulls/list/review-stamp";
import { pages } from "../../src/pulls/pagination";
import {
  fileSource,
  sourceStamp,
  verifyDescriptionSource,
  verifySource,
} from "../../src/pulls/revision";

const grant = {
  auth: "token",
  token: "private-repository-token",
  url: "https://gitlab.com/group/sub/project",
} as const;
const account = { mode: "github", token: "private-model-token" } as const;
const root = "/api/v4/projects/group%2Fsub%2Fproject/merge_requests";
const head = "b".repeat(40);
const base = "a".repeat(40);
const row = {
  iid: 7,
  id: 983,
  state: "opened",
  title: "Update parser",
  author: { id: 40, username: "contributor" },
  description: "Handle more formats",
  target_branch: "main",
  source_branch: "topic",
  source_project_id: 8891,
  draft: true,
  sha: head,
  user_notes_count: 4,
  created_at: "2026-03-01T10:00:00Z",
  updated_at: "2026-03-02T10:00:00Z",
};
const signal = new AbortController().signal;
afterEach(() => vi.restoreAllMocks());

function provider(read: (url: URL, headers: Headers) => Response) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (address, init) => {
      const url = new URL(String(address));
      expect(url.origin).toBe("https://gitlab.com");
      expect(init?.method).toBe("GET");
      return read(url, new Headers(init?.headers));
    });
}

it("lists project-local MRs and reads current approvals without leaving the target project", async () => {
  let voted = true;
  const db = new SqliteStore(":memory:");
  let lists = 0,
    identities = 0;
  provider(({ pathname, searchParams }, headers) => {
    if (pathname === root) {
      lists++;
      expect(Object.fromEntries(searchParams)).toEqual({
        scope: "all",
        state: "opened",
        per_page: "30",
        page: "2",
      });
      if (headers.has("if-none-match")) {
        expect(headers.get("if-none-match")).toBe('"page-two"');
        return new Response(null, {
          status: 304,
          headers: { "x-next-page": "" },
        });
      }
      return Response.json([row, { ...row, iid: 8 }], {
        headers: { etag: '"page-two"', "x-next-page": "3" },
      });
    }
    if (pathname === "/api/v4/user") {
      identities++;
      return Response.json({ id: 40 });
    }
    const number = Number(pathname.slice(root.length + 1).split("/")[0]);
    if (pathname === `${root}/${number}`) {
      expect(searchParams.get("include_diverged_commits_count")).toBe("true");
      return Response.json({
        ...row,
        iid: number,
        diverged_commits_count: 2,
        changes_count: "1000+",
        detailed_merge_status: "conflict",
      });
    }
    if (pathname === `${root}/${number}/commits`)
      return Response.json([{ id: head }], {
        headers: { "x-total": "9", "x-next-page": "2" },
      });
    if (pathname === `${root}/${number}/approvals`)
      return Response.json({
        approved: true,
        approvals_required: 5,
        approved_by: voted
          ? [{ user: { id: 40 } }, { user: { id: 40 } }, { user: { id: 51 } }]
          : [],
      });
    throw Error("Unexpected request");
  });
  try {
    const cache = db.scope("connected");
    const page = await readPullPage(grant, account, 2, { cache });
    expect(page.more).toBe(true);
    expect(page.items.map(({ number }) => number)).toEqual([7, 8]);
    expect(page.items[0]).toMatchObject({
      number: 7,
      title: row.title,
      author: "contributor",
      source: "topic",
      target: "main",
      draft: true,
      headCommit: head,
      openedAt: Date.parse(row.created_at),
      updatedAt: Date.parse(row.updated_at),
      comparison: { ahead: 9, behind: 2 },
      changedFiles: { count: 1000, truncated: true },
      hasConflicts: true,
      authoredByMe: true,
      approvedByMe: true,
      approvalCount: 2,
      commentCount: 4,
      hasComments: true,
    });
    expect(page.items[0].version).toBeTruthy();
    expect(identities).toBe(1);
    voted = false;
    const next = await readPullPage(grant, account, 2, { cache });
    expect(lists).toBe(2);
    expect(next.more).toBe(false);
    expect(next.items[0]).toMatchObject({
      approvedByMe: false,
      approvalCount: 0,
    });
  } finally {
    db.close();
  }
});

it("keeps incomplete comparison, vote and count evidence unknown; skips enrichments for closed MRs", async () => {
  let state = "opened";
  let approvals: unknown = {
    approved_by: [{ user: { id: 18 } }, { user: { name: "someone" } }],
  };
  let headSha = head;
  let reads = 0;
  provider(({ pathname, searchParams }) => {
    reads++;
    if (pathname === `${root}/7`)
      return Response.json({
        ...row,
        state,
        sha: searchParams.size ? headSha : head,
        changes_count: "",
        user_notes_count: -1,
        detailed_merge_status: "checking",
        merge_status: "checking",
        has_conflicts: false,
        diverged_commits_count: 0,
      });
    if (pathname === `${root}/7/commits`)
      return Response.json([{ id: head }], { headers: { "x-next-page": "2" } });
    if (pathname === "/api/v4/user") return Response.json({ id: 40 });
    if (pathname === `${root}/7/approvals`)
      return approvals
        ? Response.json(approvals)
        : new Response(null, { status: 403 });
    throw Error("Unexpected request");
  });
  const open = () => readOpenPull(grant, account, 7, signal, () => undefined);
  expect(await open()).toMatchObject({
    comparison: {
      ahead: undefined,
      behind: 0,
      unavailable: expect.any(String),
    },
    changedFiles: undefined,
    hasConflicts: undefined,
    commentCount: undefined,
    hasComments: null,
    approvedByMe: undefined,
    approvalCount: undefined,
    minimumApprovals: 1,
    authoredByMe: true,
  });
  headSha = base;
  approvals = undefined;
  const stale = await open();
  expect(stale?.comparison?.behind).toBeUndefined();
  expect(stale?.approvedByMe).toBeUndefined();
  for (state of ["merged", "closed", "locked"]) {
    reads = 0;
    expect(await open()).toBeNull();
    expect(reads).toBe(1);
  }
  state = "unexpected";
  await expect(open()).rejects.toThrow("unexpected pull request details");
});

it("does not turn a cancelled GitLab approval request into unknown feedback or success", async () => {
  const controller = new AbortController();
  provider(({ pathname }) => {
    if (pathname === root) return Response.json([row]);
    if (pathname.endsWith("/approvals"))
      controller.abort(new Error("cancelled review"));
    return Response.json({});
  });
  await expect(
    readPullPage(grant, account, 1, { signal: controller.signal }),
  ).rejects.toThrow("cancelled review");
});

it("binds the revision to complete diff refs, rejects a moving head and synthesizes authorized page URLs", async () => {
  let after = head;
  let before = base;
  provider(({ pathname, searchParams }) => {
    if (pathname === `${root}/7`)
      return Response.json({
        ...row,
        diff_refs: {
          base_sha: before,
          start_sha: "c".repeat(40),
          head_sha: after,
        },
      });

    if (pathname === `${root}/7/diffs`) {
      const page = searchParams.get("page");
      expect(["1", "2"]).toContain(page);
      return Response.json([{ file: page }], {
        headers: page === "1" ? { "x-next-page": "2" } : {},
      });
    }
    throw Error("Unexpected request");
  });
  const ctx = await pullContext(grant, account, 7, signal);
  const source = await fileSource(ctx);
  expect(source).toEqual({
    before: base,
    after: head,
    revision: JSON.stringify([head, base]),
  });
  expect(queueStamp(row, false)).toEqual(queueStamp(ctx.pr, false));
  expect(
    sameComparison(
      queueStamp(row, false),
      queueStamp({ ...row, title: "Reworded title" }, false),
    ),
  ).toBe(true);
  expect(queueStamp(row, false)).not.toEqual(
    queueStamp({ ...row, target_branch: "release" }, false),
  );
  expect(await pages(ctx, "/diffs", ({ file }) => file)).toEqual({
    items: ["1", "2"],
    truncated: false,
  });
  const stamp = sourceStamp(ctx, source);
  if (!stamp) throw Error("Missing GitLab revision stamp");
  before = "d".repeat(40);
  await expect(verifySource(ctx, stamp, signal)).rejects.toThrow("PR changed");
  after = base;
  await expect(
    fileSource(await pullContext(grant, account, 7, signal)),
  ).rejects.toThrow("current merge request revision");
});

it("keeps a GitLab description review current across approval activity but not a wording change", async () => {
  let mr = { ...row, diff_refs: { base_sha: base, head_sha: head } };
  provider(() => Response.json(mr));
  const ctx = await pullContext(grant, account, 7, signal);
  const source = await fileSource(ctx);
  const details = {
    title: mr.title,
    description: mr.description,
    queueStamp: queueStamp(mr, false),
    revision: source.revision,
    files: { items: [], truncated: false },
    commits: { items: [], truncated: false },
  };
  mr = { ...mr, user_notes_count: 7, updated_at: "2026-03-05T05:30:00Z" };
  await expect(
    verifyDescriptionSource(ctx, details, signal),
  ).resolves.toBeUndefined();
  const binding = sourceStamp(ctx, source);
  if (!binding) throw Error("Missing GitLab source binding");
  await expect(verifySource(ctx, binding, signal)).resolves.toBeUndefined();
  mr = { ...mr, description: "A new requirement" };
  await expect(verifyDescriptionSource(ctx, details, signal)).rejects.toThrow(
    "PR changed",
  );
});
