import { expect, it, onTestFinished } from "vitest";
import { SqliteStore } from "../../src/cache/sqlite-store";
import type { PullContext, PullDetails } from "../../src/pulls/context";
import { withFileCommits } from "../../src/pulls/file-commits";
import { RepositoryError } from "../../src/repository/errors";

function fixture(merge = false) {
  const ids = Array.from({ length: 13 }, (_, i) =>
    (i + 1).toString(16).padStart(40, "0"),
  );
  const head = ids[12];
  const root = new URL(
    "https://dev.azure.com/org/project/_apis/git/repositories/repo/pullrequests",
  );
  const files = Array.from({ length: 110 }, (_, i) => ({
    path: `/src/file-${i}.ts`,
    status: ["add", "edit", "delete"][i % 3],
  }));
  const origin = files.map((_, i) => ids[i < 40 ? 2 : i < 99 ? 1 : i - 97]);
  const revision = JSON.stringify([head, ids[0]]);
  const details: PullDetails = {
    title: "Changes",
    description: "",
    revision,
    headCommit: head,
    files: { items: files, truncated: false },
    commits: {
      items: ids
        .slice(1)
        .reverse()
        .map((id) => ({ id, message: "" })),
      truncated: false,
    },
  };
  const reads: string[] = [];
  let unavailable = false;
  const ctx: PullContext = {
    github: false,
    root,
    pr: {},
    read: () => {
      throw Error("Unexpected PR read");
    },
    request: () => {
      throw Error("Unexpected raw read");
    },
    async get(url) {
      reads.push(url.pathname);
      const path = url.searchParams.get("itemPath");
      const [, id, changes] =
        /\/commits\/(\w+)(\/changes)?$/.exec(url.pathname) ?? [];
      const i = ids.indexOf(id);
      if (unavailable && (path || (changes && i === 1)))
        throw new RepositoryError("Unavailable history", 503);
      const data = path
        ? {
            value: [
              { commitId: origin[files.findIndex((f) => f.path === path)] },
            ],
          }
        : changes
          ? {
              changes: files
                .flatMap((f, index) =>
                  origin[index] === id ||
                  ((index < 40 || index === 109) && i === 1) ||
                  (index === 108 && i === 10)
                    ? [{ item: { path: f.path }, changeType: f.status }]
                    : [],
                )
                .slice(
                  Number(url.searchParams.get("skip")),
                  Number(url.searchParams.get("skip")) + 100,
                ),
            }
          : {
              commitId: id,
              comment: "Change",
              parents:
                merge && id === head
                  ? [ids[11], ids[10]]
                  : [ids[merge && i === 11 ? 7 : i - 1]],
            };
      return { data, headers: new Headers() };
    },
  };
  const store = new SqliteStore(":memory:");
  onTestFinished(() => store.close());
  const cache = store.scope("test");
  const key = "repo";
  function seed(
    cacheKey: string,
    origins: [string, string][],
    noHistory: string[] = [],
  ) {
    cache.set(key, "file-commits-v1", cacheKey, {
      root: root.href,
      revision,
      origins,
      noHistory,
    });
  }
  async function open(allow = true) {
    return (
      await withFileCommits(
        ctx,
        details,
        key,
        7,
        new AbortController().signal,
        cache,
        async () => allow,
      )
    ).files.items.map((f) => f.lastCommit);
  }
  return {
    files,
    origin,
    reads,
    seed,
    open,
    setUnavailable: (value: boolean) => {
      unavailable = value;
    },
  };
}

it.each([false, true])(
  "resolves 110 files across 12 Azure commits on the first open (merge: %s)",
  async (merge) => {
    const { open, origin, reads } = fixture(merge);
    expect(await open()).toEqual(origin);
    expect(reads.length).toBeLessThan(32);
    expect(
      reads.filter((r) => r.endsWith("/commits")).length,
    ).toBeLessThanOrEqual(2);
  },
);

it("keeps confirmed links from both caches but publishes no guessed matches from a partial merge scan", async () => {
  const { files, origin, open, seed, setUnavailable } = fixture(true);
  seed("7", [[files[109].path, origin[109]]]);
  seed("azure-parents:7", [[files[108].path, origin[108]]]);
  setUnavailable(true);
  expect((await open()).filter(Boolean)).toEqual(origin.slice(108));
  setUnavailable(false);
  expect(await open()).toEqual(origin);
});

it("recovers both generations of partial Azure links without bypassing the live access check", async () => {
  const { files, origin, open, seed, reads } = fixture();
  seed("7", [[files[0].path, origin[0]]]);
  seed("azure-parents:7", [[files[1].path, origin[1]]], [files[2].path]);
  expect((await open(false)).every((id) => id === undefined)).toBe(true);
  expect(reads).toEqual([]);
  expect(await open()).toEqual(origin);
  reads.length = 0;
  expect(await open()).toEqual(origin);
  expect(reads).toEqual([]);
});
