import { expect, it, onTestFinished, vi } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { filesFromPullComparison } from "../../src/contracts/commit-files";
import {
  PreparedPulls,
  readCommitFiles,
  readCommitSnapshot,
} from "../../src/pulls/details";

const head = "a".repeat(40),
  base = "b".repeat(40),
  earlier = "c".repeat(40);
const paths = [
  "renamed #1.ts",
  "deleted.ts",
  ...Array.from({ length: 38 }, (_, i) => `src/${i}.ts`),
];
const credentials = { mode: "github", token: "private-token" } as const;
const repoId = "11111111-2222-3333-4444-555555555555";
const providers = {
  github: "https://github.com/acme/tool",
  gitlab: "https://gitlab.com/group/sub/tool",
  azure: "https://dev.azure.com/org/proj/_git/tool",
};
const transient = "private-transient.ts";

it("reuses the PR file list only for the exact parent-to-head comparison, never a partial list", () => {
  const details = {
    title: "PR",
    description: "",
    headCommit: head,
    revision: JSON.stringify([head, base]),
    commits: {
      items: [{ id: head, message: "", soleParent: base }],
      truncated: false,
    },
    files: { items: [{ path: transient, status: "added" }], truncated: false },
  };
  expect(filesFromPullComparison(details, head)?.paths).toEqual([transient]);
  expect(filesFromPullComparison(details, earlier)).toBeUndefined();
  expect(
    filesFromPullComparison(
      { ...details, revision: JSON.stringify([head, earlier]) },
      head,
    ),
  ).toBeUndefined();
  expect(
    filesFromPullComparison(
      { ...details, files: { ...details.files, truncated: true } },
      head,
    ),
  ).toBeUndefined();
});

function fixture(
  provider: keyof typeof providers,
  onCommitRead?: () => void,
  pathResponse?: (path: string) => Promise<Response | undefined>,
) {
  const azure = provider === "azure",
    github = provider === "github";
  const grant = {
    url: providers[provider],
    auth: "token" as const,
    token: "private-pat",
  };
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const scope = db.scope("signed-in");
  const prepared = new PreparedPulls(scope);
  const state = {
    head,
    single: false,
    truncated: false,
    linear: true,
    omitListedParents: false,
    denied: false,
    commitPageUnavailable: false,
    unavailablePaths: new Set<string>(),
    split: false,
  };
  const reads: string[] = [];
  const displayPath = (path: string) => (azure ? `/${path}` : path);
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      expect(init?.method).toBe("GET");
      const { pathname, searchParams } = new URL(String(input));
      const path = searchParams.get(azure ? "itemPath" : "path");
      if (path !== null) {
        reads.push(`path:${path}`);
        const override = await pathResponse?.(path);
        if (override) return override;
        expect(
          searchParams.get(
            azure ? "itemVersion.version" : github ? "sha" : "ref_name",
          ),
        ).toBe(state.head);
        if (state.denied) return new Response(null, { status: 403 });
        if (state.unavailablePaths.has(path))
          return new Response(null, { status: 404 });
        const id = path === displayPath(paths[0]) ? earlier : state.head;
        return Response.json(
          azure
            ? { value: [{ commitId: id }] }
            : [github ? { sha: id } : { id }],
        );
      }
      const githubFile = (name: string) => ({
        filename: name,
        status:
          name === transient
            ? "renamed"
            : name === paths[1]
              ? "removed"
              : "modified",
        ...(name === transient && {
          previous_filename: "private-old.ts",
          patch: "+private content",
        }),
        sha: base,
      });
      const gitlabFile = (name: string) => ({
        new_path: name,
        old_path: name === transient || name === paths[0] ? "old.ts" : name,
        renamed_file: name === transient || name === paths[0],
        deleted_file: name === paths[1],
      });
      const azureFile = (name: string) => ({
        item: { path: displayPath(name) },
        changeType:
          name === transient ? "rename" : name === paths[1] ? "delete" : "edit",
        ...(name === transient && { originalPath: "/private-old.ts" }),
      });
      if (azure && pathname.endsWith(`/commits/${earlier}/changes`)) {
        reads.push("earlier files");
        return Response.json({ changes: paths.map(azureFile) });
      }
      if (azure && pathname.endsWith(`/commits/${earlier}`)) {
        reads.push("earlier metadata");
        return Response.json({
          commitId: earlier,
          comment: "Change files",
          parents: [base],
        });
      }
      if (
        pathname.endsWith(`/commits/${state.head}/changes`) ||
        pathname.endsWith(`/commits/${state.head}/diff`) ||
        (github &&
          pathname.endsWith(`/commits/${state.head}`) &&
          !pathname.includes("/git/commits/"))
      ) {
        reads.push("commit files");
        onCommitRead?.();
        if (state.denied) return new Response(null, { status: 403 });
        if (state.commitPageUnavailable)
          return new Response(null, { status: 503 });
        const more = state.split && searchParams.get("page") === "1";
        const touched = state.split
          ? more
            ? paths
            : [transient]
          : [...paths.slice(1), transient];
        return Response.json(
          azure
            ? { changes: touched.map(azureFile) }
            : github
              ? {
                  sha: state.head,
                  commit: { message: "Change files" },
                  parents: [{ sha: earlier }],
                  files: touched.map(githubFile),
                }
              : touched.map(gitlabFile),
          more ? { headers: { link: '<unused>; rel="next"' } } : undefined,
        );
      }
      if (pathname.endsWith(`/commits/${state.head}`)) {
        reads.push("access");
        return state.denied
          ? new Response(null, { status: 403 })
          : Response.json({
              sha: state.head,
              id: state.head,
              commitId: state.head,
              comment: "Change files",
              parents: state.linear ? [earlier] : [earlier, base],
            });
      }
      if (pathname.endsWith("/7"))
        return Response.json({
          number: 7,
          iid: 7,
          pullRequestId: 7,
          title: "Changes",
          changes_count: String(paths.length),
          changed_files: paths.length,
          commits: state.truncated ? 251 : state.single ? 1 : 2,
          repository: { id: repoId },
          head: { sha: state.head },
          base: { sha: base },
          sha: state.head,
          diff_refs: { head_sha: state.head, base_sha: base },
          supportsIterations: false,
          lastMergeSourceCommit: { commitId: state.head },
          lastMergeTargetCommit: { commitId: base },
        });
      if (pathname.endsWith("/7/commits")) {
        const rows = (state.single ? [state.head] : [earlier, state.head]).map(
          (id) => {
            const parent = id === earlier ? base : earlier;
            return {
              id,
              sha: id,
              commitId: id,
              comment: "change",
              message: "change",
              commit: { message: "change" },
              parents: state.omitListedParents
                ? undefined
                : state.linear
                  ? [github ? { sha: parent } : parent]
                  : [],
              parent_ids: state.linear ? [parent] : [],
            };
          },
        );
        return Response.json(azure ? { value: rows } : rows);
      }
      if (pathname.endsWith("/7/files"))
        return Response.json(paths.map(githubFile));
      if (pathname.endsWith("/7/diffs"))
        return Response.json(paths.map(gitlabFile));
      if (pathname.endsWith("/diffs/commits"))
        return Response.json({
          changes: (searchParams.get("diffCommonCommit") === "false"
            ? state.linear
              ? [...paths.slice(1), transient]
              : [transient]
            : paths
          ).map(azureFile),
          allChangesIncluded: true,
        });
      if (pathname.endsWith("/repositories/tool"))
        return Response.json({ id: repoId });
      return Response.json([]);
    });
  onTestFinished(() => spy.mockRestore());
  const open = async (signal = new AbortController().signal) =>
    (await prepared.open(grant, credentials, 7, signal)).details.files.items;
  const counts = async () =>
    (await prepared.open(grant, credentials, 7, new AbortController().signal))
      .details.commitFileCounts;
  const filesFor = (id: string) =>
    readCommitFiles(
      grant,
      credentials,
      7,
      id,
      new AbortController().signal,
      scope,
    );
  const snapshot = () =>
    readCommitSnapshot(
      grant,
      credentials,
      7,
      head,
      new AbortController().signal,
      scope,
    );
  return { state, reads, open, counts, displayPath, filesFor, snapshot };
}

it.each(["github", "gitlab", "azure"] as const)(
  "lists paths from the commit on %s, not just paths retained in the PR",
  async (provider) => {
    const { filesFor, reads, displayPath, state } = fixture(provider);
    const first = await filesFor(head);
    expect(first).toEqual({
      paths: [...paths.slice(1), transient].map(displayPath),
      mayBeIncomplete: provider === "gitlab",
    });
    expect(reads).toEqual(["commit files"]);
    await expect(filesFor("main")).rejects.toThrow("Invalid commit ID");
    await expect(filesFor("d".repeat(40))).rejects.toThrow("not listed");
    expect(reads).toEqual(["commit files"]);
    expect(await filesFor(head)).toEqual(first);
    state.denied = true;
    await expect(filesFor(head)).rejects.toThrow();
    expect(reads).toEqual(["commit files", "access", "access"]);
  },
);

it("shares an immutable GitHub file page between attribution, expansion and a commit review", async () => {
  const { counts, filesFor, snapshot, reads } = fixture("github");
  expect(await counts()).toEqual({ [head]: paths.length });
  expect((await filesFor(head)).paths).toEqual([...paths.slice(1), transient]);
  const result = await snapshot();
  expect(result.details.description).toBe("Change files");
  expect(result.entries.find((e) => e.file.path === transient)).toMatchObject({
    before: earlier,
    after: head,
    file: { previousPath: "private-old.ts" },
    row: { patch: "+private content" },
  });

  expect(reads.filter((read) => read === "commit files")).toHaveLength(1);
});

it("does not save a partial count when attribution finds every PR path before the last commit page", async () => {
  const { counts, filesFor, state, reads } = fixture("github");
  state.split = true;
  expect(await counts()).toBeUndefined();
  expect((await filesFor(head)).paths).toEqual([...paths, transient]);
  expect(await counts()).toEqual({ [head]: paths.length + 1 });
  expect(reads.filter((r) => r === "commit files")).toHaveLength(2);
});

it.each([true, false])(
  "shares Azure review paths with expansion only for equivalent diffs (single parent: %s)",
  async (singleParent) => {
    const { state, counts, snapshot, filesFor, reads } = fixture("azure");
    state.linear = singleParent;
    state.single = true;
    const reviewed = await snapshot();
    const count = (await counts())?.[head];
    expect(count).toBe(singleParent ? reviewed.entries.length : undefined);
    const files = await filesFor(head);
    expect(files.paths).toEqual(
      [...paths.slice(1), transient].map((path) => `/${path}`),
    );
    expect(reads.filter((read) => read === "commit files")).toHaveLength(
      singleParent ? 0 : 1,
    );
    state.denied = true;
    await expect(filesFor(head)).rejects.toThrow();
  },
);

it.each(["github", "azure", "gitlab"] as const)(
  "returns links with the file list and reuses them only after a live grant check on %s",
  async (provider) => {
    const { state, reads, open, displayPath } = fixture(provider);
    const first = await open();
    expect(first.map((f) => f.lastCommit)).toEqual([
      earlier,
      ...paths.slice(1).map(() => head),
    ]);
    expect(reads).toEqual(
      provider === "gitlab"
        ? ["commit files", `path:${displayPath(paths[0])}`]
        : ["commit files"],
    );
    reads.length = 0;
    expect(await open()).toEqual(first);
    expect(reads).toEqual(["access"]);
    state.denied = true;
    expect((await open()).every((f) => !f.lastCommit)).toBe(true);
    state.denied = false;
    state.head = "d".repeat(40);
    expect((await open())[1].lastCommit).toBe(state.head);
    expect(reads).toContain("commit files");
  },
);

it("links all files on the first open when Azure omits parents from a linear PR's commit list", async () => {
  const { open, state, reads } = fixture("azure");
  state.omitListedParents = true;
  expect((await open()).map((file) => file.lastCommit)).toEqual([
    earlier,
    ...paths.slice(1).map(() => head),
  ]);
  expect(reads).toEqual(["access", "commit files"]);
});

it("does not infer a linear Azure history when the commit itself has two parents", async () => {
  const { open, state, reads } = fixture("azure", undefined, async (path) =>
    path === `/${paths[1]}`
      ? Response.json({ value: [{ commitId: earlier }] })
      : undefined,
  );
  state.omitListedParents = true;
  state.linear = false;
  const files = await open();
  expect(reads[0]).toBe("access");
  expect(files[0].lastCommit).toBe(earlier);
  expect(files[1].lastCommit).toBe(earlier);
  expect(reads.filter((read) => read.startsWith("path:"))).toHaveLength(12);
  expect(files.filter((file) => file.lastCommit)).toHaveLength(13);
  expect(files.at(-1)?.lastCommit).toBeUndefined();
  expect((await open()).filter((file) => file.lastCommit)).toHaveLength(25);
});

it("keeps resolving other Azure paths after a deleted file's history returns 404", async () => {
  const { open, state, displayPath } = fixture("azure");
  state.linear = false;
  state.unavailablePaths.add(displayPath(paths[1]));
  const files = await open();
  expect(files[1].lastCommit).toBeUndefined();
  expect(files[10].lastCommit).toBe(head);
  state.unavailablePaths.clear();
  for (let i = 0; i < 4; i++) await open();
  expect((await open())[1].lastCommit).toBe(head);
});

it("adds no reads for a single-commit PR and bounds ambiguous history without guessing", async () => {
  const { state, reads, open } = fixture("github");
  state.single = true;
  expect((await open()).every((f) => f.lastCommit === head)).toBe(true);
  expect(reads).toEqual([]);
  state.single = false;
  state.linear = false;
  state.head = "d".repeat(40);
  const files = await open();
  expect(reads).toHaveLength(12);
  expect(files[0].lastCommit).toBe(earlier);
  expect(files.at(-1)?.lastCommit).toBeUndefined();
  for (const resolved of [24, 36, paths.length]) {
    reads.length = 0;
    expect((await open()).filter((f) => f.lastCommit)).toHaveLength(resolved);
    expect(
      reads.filter((read) => read.startsWith("path:")).length,
    ).toBeLessThanOrEqual(12);
  }
  reads.length = 0;
  expect((await open()).at(-1)?.lastCommit).toBe(state.head);
  expect(reads).toEqual(["access"]);
});

it("keeps the file list usable when history is denied and retries after access is granted", async () => {
  const { state, reads, open } = fixture("github");
  state.denied = true;
  const files = await open();
  expect(files.map((file) => file.path)).toEqual(paths);
  expect(files.every((file) => !file.lastCommit)).toBe(true);
  expect(reads).toEqual(["commit files"]);
  state.denied = false;
  expect((await open())[0].lastCommit).toBe(earlier);
});

it("spends the remaining budget on path histories when a commit page fails, then resumes", async () => {
  const { state, reads, open } = fixture("github");
  state.commitPageUnavailable = true;
  const first = await open();
  expect(reads).toEqual([
    "commit files",
    ...paths.slice(0, 11).map((p) => `path:${p}`),
  ]);
  expect(first[0].lastCommit).toBe(earlier);
  expect(first[11].lastCommit).toBeUndefined();
  reads.length = 0;
  const second = await open();
  expect(reads).toEqual([
    "access",
    ...paths.slice(11, 23).map((p) => `path:${p}`),
  ]);
  expect(second[0].lastCommit).toBe(earlier);
  expect(second[22].lastCommit).toBe(head);
});

it.each([401, 403, 429])(
  "stops scheduling history batches on HTTP %i without caching failures as missing links",
  async (status) => {
    let denied = true;
    const { open, state, reads } = fixture("github", undefined, async () =>
      denied ? new Response(null, { status }) : undefined,
    );
    state.linear = false;
    expect((await open()).every((f) => !f.lastCommit)).toBe(true);
    expect(reads.splice(0)).toEqual(
      paths.slice(0, 3).map((path) => `path:${path}`),
    );
    denied = false;
    expect((await open()).filter((f) => f.lastCommit)).toHaveLength(12);
    expect(reads).toEqual(paths.slice(0, 12).map((path) => `path:${path}`));
  },
);

it("a late failed batch cannot erase links or rewind another open's cursor", async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let waiting = 0;
  const { open, state, reads } = fixture("github", undefined, async () => {
    if (++waiting > 3) return;
    await pending;
    return new Response(null, { status: 404 });
  });
  state.linear = false;
  const slower = open();
  try {
    await vi.waitFor(() => expect(waiting).toBe(3));
    expect((await open()).filter((f) => f.lastCommit)).toHaveLength(12);
    expect((await open()).filter((f) => f.lastCommit)).toHaveLength(24);
  } finally {
    release();
    await slower;
  }
  reads.length = 0;
  const next = await open();
  expect(next.filter((f) => f.lastCommit)).toHaveLength(36);
  expect(reads.filter((r) => r.startsWith("path:"))).toEqual(
    paths.slice(24, 36).map((path) => `path:${path}`),
  );
});

it.each([1, 12])(
  "reaches untried paths before retrying %i failed history lookups",
  async (failures) => {
    const { state, reads, open } = fixture("github");
    state.linear = false;
    state.unavailablePaths = new Set(
      failures === 1 ? [paths[3]] : paths.slice(0, failures),
    );
    const files = await open();
    expect(files[3].lastCommit).toBeUndefined();
    expect(files.filter((file) => file.lastCommit)).toHaveLength(12 - failures);
    reads.length = 0;
    const next = await open();
    expect(next.filter((file) => file.lastCommit)).toHaveLength(24 - failures);
    expect(reads.filter((read) => read.startsWith("path:"))).toEqual(
      paths.slice(12, 24).map((path) => `path:${path}`),
    );
    state.unavailablePaths.clear();
    for (let i = 0; i < 3; i++) await open();
    expect((await open()).every((file) => file.lastCommit)).toBe(true);
  },
);

it("resumes a truncated listing without attributing paths to unconfirmed commits", async () => {
  const { state, open, reads } = fixture("github");
  state.truncated = state.single = true;
  for (const resolved of [11, 23, 35, 39]) {
    const items = await open();
    expect(items.filter((item) => item.lastCommit)).toHaveLength(resolved);
    expect(items[0].lastCommit).toBeUndefined(); // Its last touch isn't listed yet.
  }
  reads.length = 0;
  state.truncated = state.single = false;
  expect((await open())[0].lastCommit).toBe(earlier);
  expect(reads.filter((r) => r.startsWith("path:"))).toEqual([]);
});

it("does not turn a cancelled history read into a complete file list or cache it", async () => {
  const controller = new AbortController();
  const { open, reads } = fixture("github", () => controller.abort());
  await expect(open(controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect((await open())[0].lastCommit).toBe(earlier);
  expect(reads).toEqual(["commit files", "commit files"]);
});
