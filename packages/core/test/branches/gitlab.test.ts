import { afterEach, expect, it, vi } from "vitest";
import {
  getBranchComparison,
  listBranches,
  reviewBranch,
} from "../../src/branches/review";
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
function gitlab() {
  const refs = { base, head, ancestor };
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
        [{ name: "trunk" }, { name: "release" }, { name: branch }],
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
      expect(params.getAll("refs[]")).toEqual([base, head]);
      return Response.json({ id: refs.ancestor });
    }
    if (path !== "/repository/compare")
      throw Error("Unexpected GitLab request");
    expect(Object.fromEntries(params)).toEqual({
      from: base,
      to: head,
      straight: "false",
    });
    return Response.json({
      compare_timeout: true,
      commit: { id: head },
      commits: [
        {
          id: head,
          title: "Move draft handling",
          committed_date: "2026-01-01T00:00:00Z",
        },
      ],
      diffs: [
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
