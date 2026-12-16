import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  getBranchComparison,
  listBranches,
  openBranchComparison,
  reviewBranch,
} from "../../src/branches/review";
import { SqliteStore } from "../../src/cache/sqlite-store";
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

const project = { ...grant, url: "https://gitlab.com/group/sub/project" };
const root = "/api/v4/projects/group%2Fsub%2Fproject";
const diff = "@@ -1 +1 @@\n-old\n+new";
function gitlab({
  refs = { base, head, ancestor },
  diffs,
  response,
  raw,
}: {
  refs?: { base: string; head: string; ancestor: string };
  diffs?: Record<string, unknown>[];
  response?: () => Response;
  raw?: (path: string, ref: string | null) => Response;
} = {}) {
  const fetch = vi.fn(async (url: URL, init: RequestInit) => {
    expect(init.method).toBe("GET");
    expect(url.origin).toBe("https://gitlab.com");
    expect(url.pathname.startsWith(root)).toBe(true);
    expect(new Headers(init.headers).get("PRIVATE-TOKEN")).toBe(project.token);
    const path = url.pathname.slice(root.length);
    const params = url.searchParams;
    if (!path)
      return Response.json({
        path_with_namespace: "Group/Sub/Project",
        default_branch: "trunk",
      });
    if (path === "/repository/branches") {
      expect(params.get("page")).toBe("2");
      return Response.json(
        [
          { name: "trunk" },
          { name: "release" },
          { name: "-unsupported" },
          { name: branch },
        ],
        {
          headers: { "x-next-page": "3" },
        },
      );
    }
    for (const [name, id] of [
      ["trunk", refs.base],
      ["release", refs.base],
      [branch, refs.head],
    ])
      if (path === `/repository/branches/${encodeURIComponent(name)}`)
        return Response.json({ name, commit: { id } });
    if (path === "/repository/merge_base") {
      expect(params.getAll("refs[]")).toEqual([refs.base, refs.head]);
      return Response.json({ id: refs.ancestor });
    }
    if (raw && path.startsWith("/repository/files/"))
      return raw(path, params.get("ref"));
    if (path !== "/repository/compare")
      throw Error("Unexpected GitLab request");
    expect(Object.fromEntries(params)).toEqual({
      from: refs.base,
      to: refs.head,
      straight: "false",
    });
    if (response) return response();
    return Response.json({
      compare_timeout: true,
      commit: { id: refs.head },
      commits: [
        {
          id: refs.head,
          title: "Move draft handling",
          committed_date: "2026-01-01T00:00:00Z",
        },
      ],
      diffs: diffs ?? [
        {
          old_path: "before.ts",
          new_path: "after.ts",
          renamed_file: true,
          diff,
        },
        { old_path: "c.ts", new_path: "c.ts", collapsed: true, diff },
        { old_path: "b.ts", new_path: "b.ts", too_large: true, diff: "" },
        { old_path: "i.ts", new_path: "i.ts", diff: "@@ -1,2 +1,2 @@\n-x\n+y" },
      ],
    });
  });
  vi.stubGlobal("fetch", fetch);
  return { refs, fetch };
}
afterEach(() => vi.unstubAllGlobals());

it("keeps a GitLab SHA-256 comparison, including the reviewed head, verifiable when reopened", async () => {
  const refs = {
    head: "a".repeat(64),
    base: "b".repeat(64),
    ancestor: "c".repeat(64),
  };
  gitlab({ refs });
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const store = db.scope("desktop");
  const compare = () =>
    openBranchComparison(project, credentials, branch, signal, { store });
  const { revision, mergeBase, commits } = await compare();
  expect(mergeBase).toBe(refs.ancestor);
  expect(commits.items[0].id).toBe(refs.head);
  await reviewBranch(engine(), { ...request(revision), grant: project, store });
  expect((await compare()).cached?.files[0].report.reviewedHead).toBe(
    refs.head,
  );
  refs.ancestor = ancestor;
  await expect(compare()).rejects.toThrow("unexpected branch comparison");
});

it("keeps GitLab branch mode and rename metadata only for verified equal contents", async () => {
  let after = "same";
  const refs = {
    head: "a".repeat(64),
    base: "b".repeat(64),
    ancestor: "c".repeat(64),
  };
  gitlab({
    refs,
    diffs: [
      {
        old_path: "before.sh",
        new_path: "after.sh",
        renamed_file: true,
        a_mode: "100644",
        b_mode: "100755",
        diff: "",
      },
    ],
    raw(path, ref) {
      if (path === "/repository/files/before.sh/raw" && ref === refs.ancestor)
        return new Response("same");
      if (path === "/repository/files/after.sh/raw" && ref === refs.head)
        return new Response(after);
      throw Error("Unexpected file version");
    },
  });
  const compare = () =>
    getBranchComparison(project, credentials, branch, signal);
  expect((await compare()).files.items[0]).toMatchObject({
    partial: false,
    patch:
      "old mode 100644\nnew mode 100755\nsimilarity index 100%\nrename from before.sh\nrename to after.sh",
  });
  after = "different";
  expect((await compare()).files.items[0]).toMatchObject({
    partial: true,
    patch: "old mode 100644\nnew mode 100755",
  });
});

it("includes old and new modes in patch identity and reviewed evidence, not as proof of omitted text", async () => {
  const file = {
    old_path: "run.sh",
    new_path: "run.sh",
    a_mode: "100644",
    b_mode: "100755",
    // Large enough to require more than one assessment block.
    diff: `@@ -1 +1 @@\n-#!/bin/sh\n+${"x".repeat(60_000)}`,
  };
  gitlab({
    diffs: [
      file,
      {
        ...file,
        old_path: "omitted",
        new_path: "omitted",
        diff: "",
        collapsed: true,
      },
    ],
  });
  const compare = () =>
    getBranchComparison(project, credentials, branch, signal);
  const comparison = await compare();
  const modes = "old mode 100644\nnew mode 100755";
  expect(comparison.files.items[0]).toMatchObject({
    patch: `${modes}\n${file.diff}`,
    partial: false,
  });
  expect(comparison.files.items[1]).toMatchObject({
    patch: modes,
    partial: true,
  });
  const model = {
    ...engine(),
    combineFileSummaries: vi.fn(async () => ({
      summary: "The executable script now runs with a different interpreter.",
    })),
  };
  await reviewBranch(model, {
    ...request(comparison.revision),
    grant: project,
  });
  expect(
    model.summariseFile.mock.calls.some(([, change]) =>
      change.patch.includes(modes),
    ),
  ).toBe(true);
  file.b_mode = "100644";
  expect((await compare()).files.items[0].fingerprint).not.toBe(
    comparison.files.items[0].fingerprint,
  );
});

it("retains a complete text patch after large excluded files", async () => {
  const diffs = Array.from({ length: 4 }, (_, i) => ({
    old_path: `${i}.csv`,
    new_path: `${i}.csv`,
    diff: `@@ -1 +1 @@\n-${"x".repeat(511_000)}\n+y`,
  }));
  diffs.push({ old_path: "code.ts", new_path: "code.ts", diff });
  gitlab({ diffs });
  const comparison = await getBranchComparison(
    project,
    credentials,
    branch,
    signal,
  );
  expect(comparison.files.items.at(-1)).toMatchObject({
    patch: diff,
    partial: false,
  });
  expect(
    (
      await reviewBranch(engine(), {
        ...request(comparison.revision),
        grant: project,
      })
    ).files.map((f) => f.path),
  ).toEqual(["code.ts"]);
});

it("cancels a large compare stream before decoding the JSON, even without Content-Length", async () => {
  const cancel = vi.fn();
  const chunk = new Uint8Array(1024 * 1024);
  let remaining = 12;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining-- > 0) controller.enqueue(chunk);
      else controller.close();
    },
    cancel,
  });
  const response = new Response(body);
  const json = vi.spyOn(response, "json");
  gitlab({ response: () => response });
  await expect(
    getBranchComparison(project, credentials, branch, signal),
  ).rejects.toThrow("8 MiB");
  expect(cancel).toHaveBeenCalledOnce();
  expect(json).not.toHaveBeenCalled();
});

it("lists GitLab candidates and reviews only complete merge-base diffs, then writes a partial overview", async () => {
  gitlab();
  const targetBranch = () => "release";
  await expect(
    listBranches(project, credentials, 2, signal, targetBranch),
  ).resolves.toEqual({
    defaultBranch: "release",
    branches: ["trunk", branch],
    more: true,
  });
  const comparison = await getBranchComparison(
    project,
    credentials,
    branch,
    signal,
    targetBranch,
  );
  expect(comparison).toMatchObject({
    defaultBranch: "release",
    mergeBase: ancestor,
    head,
    base,
    commits: { items: [{ id: head, message: "Move draft handling" }] },
    files: {
      truncated: true,
      items: [
        {
          path: "after.ts",
          previousPath: "before.ts",
          status: "renamed",
          partial: false,
          patch: diff,
        },
        { path: "c.ts", partial: true },
        { path: "b.ts", partial: true },
        { path: "i.ts", partial: true },
      ],
    },
  });
  const model = engine();
  const result = await reviewBranch(model, {
    ...request(comparison.revision),
    grant: project,
    targetBranch,
  });
  expect(result.files.map((file) => file.path)).toEqual(["after.ts"]);
  expect(model.summarisePull.mock.calls[0][1]).toMatchObject({
    branchComparison: true,
    partial: true,
  });
});

it("does not review a behind-only branch and rejects an overview if the target moved during synthesis", async () => {
  const { refs } = gitlab();
  refs.ancestor = head;
  expect(
    (await getBranchComparison(project, credentials, branch, signal)).files,
  ).toEqual({ items: [], truncated: false });
  refs.ancestor = ancestor;
  const { revision } = await getBranchComparison(
    project,
    credentials,
    branch,
    signal,
  );
  const model = engine();
  model.summarisePull.mockImplementationOnce(async (...args) => {
    refs.base = "d".repeat(40);
    return engine().summarisePull(...args);
  });
  await expect(
    reviewBranch(model, { ...request(revision), grant: project }),
  ).rejects.toBeInstanceOf(StaleFileDiffError);
});
