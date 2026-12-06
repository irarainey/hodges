import { expect, it, onTestFinished, vi } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import { PreparedPulls } from "../../src/pulls/details";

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

function fixture(provider: keyof typeof providers, onCommitRead?: () => void) {
  const azure = provider === "azure",
    github = provider === "github";
  const grant = {
    url: providers[provider],
    auth: "token" as const,
    token: "private-pat",
  };
  const db = new SqliteStore(":memory:");
  onTestFinished(() => db.close());
  const prepared = new PreparedPulls(db.scope("signed-in"));
  const state = { head, single: false, linear: true, denied: false };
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
        expect(
          searchParams.get(
            azure ? "itemVersion.version" : github ? "sha" : "ref_name",
          ),
        ).toBe(state.head);
        if (state.denied) return new Response(null, { status: 403 });
        const id = path === displayPath(paths[0]) ? earlier : state.head;
        return Response.json(
          azure
            ? { value: [{ commitId: id }] }
            : [github ? { sha: id } : { id }],
        );
      }
      const githubFile = (name: string) => ({
        filename: name,
        status: name === paths[1] ? "removed" : "modified",
        sha: base,
      });
      const gitlabFile = (name: string) => ({
        new_path: name,
        old_path: name === paths[0] ? "old.ts" : name,
        renamed_file: name === paths[0],
        deleted_file: name === paths[1],
      });
      const azureFile = (name: string) => ({
        item: { path: displayPath(name) },
        changeType: name === paths[1] ? "delete" : "edit",
      });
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
        const touched = paths.slice(1);
        return Response.json(
          azure
            ? { changes: touched.map(azureFile) }
            : github
              ? { sha: state.head, files: touched.map(githubFile) }
              : touched.map(gitlabFile),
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
          commits: state.single ? 1 : 2,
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
              parents: state.linear ? [github ? { sha: parent } : parent] : [],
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
          changes: paths.map(azureFile),
          allChangesIncluded: true,
        });
      if (pathname.endsWith("/repositories/tool"))
        return Response.json({ id: repoId });
      return Response.json([]);
    });
  onTestFinished(() => spy.mockRestore());
  const open = async (signal = new AbortController().signal) =>
    (await prepared.open(grant, credentials, 7, signal)).details.files.items;
  return { state, reads, open, displayPath };
}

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
  reads.length = 0;
  expect(await open()).toEqual(files);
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

it("does not turn a cancelled history read into a complete file list or cache it", async () => {
  const controller = new AbortController();
  const { open, reads } = fixture("github", () => controller.abort());
  await expect(open(controller.signal)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect((await open())[0].lastCommit).toBe(earlier);
  expect(reads).toEqual(["commit files", "commit files"]);
});
