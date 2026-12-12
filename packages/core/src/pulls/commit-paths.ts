import { isGitObjectId } from "../repository/object-id";
import { azureFileEntries } from "./changed-files";
import { githubCommitPage } from "./commit-pages";
import { invalid, list, object, type PullContext, text } from "./context";
import { gitlabDiffPage } from "./gitlab-diffs";
import { collect, hasNextPage } from "./pagination";

export async function lastPathCommit(
  ctx: PullContext,
  head: string,
  path: string,
): Promise<string | null> {
  const url = new URL(ctx.gitlab ? "repository/commits" : "commits", ctx.root);
  if (ctx.github || ctx.gitlab) {
    url.searchParams.set(ctx.github ? "sha" : "ref_name", head);
    url.searchParams.set("path", path);
    url.searchParams.set("per_page", "1");
    if (ctx.gitlab) url.searchParams.set("order", "topo");
  } else {
    url.search = new URLSearchParams({
      "api-version": "7.1",
      "itemVersion.versionType": "commit",
      "itemVersion.version": head,
      itemPath: path,
      excludeDeletes: "false",
      $top: "1",
    }).toString();
  }
  const { data } = await ctx.get(url);
  const [first] = list(
    ctx.github || ctx.gitlab ? data : object(data).value,
    "commits",
  );
  if (first === undefined) return null;
  const id = object(first)[ctx.github ? "sha" : ctx.gitlab ? "id" : "commitId"];
  return isGitObjectId(id) ? id : invalid("commit.id");
}

export async function azureCommitChanges(
  ctx: PullContext,
  sha: string,
  page: number,
) {
  const load = async () => {
    const url = new URL(`commits/${sha}/changes`, ctx.root);
    url.search = new URLSearchParams({
      "api-version": "7.1",
      top: "100",
      skip: String((page - 1) * 100),
    }).toString();
    const changes = list(object((await ctx.get(url)).data).changes);
    return {
      entries: azureFileEntries(changes, undefined, sha, "commit-changes"),
      more: changes.length === 100,
    };
  };
  return ctx.immutable?.read(sha, `azure-changes:${page}`, load) ?? load();
}

// Attribution matches both sides of a rename; the panel lists its new path only.
export async function changedCommitPaths(
  ctx: PullContext,
  sha: string,
  filter?: { wanted: ReadonlySet<string>; takeRead: () => boolean },
) {
  const paths = new Set<string>();
  const listedPaths = filter ? new Set<string>() : paths;
  let stopped = false;
  const remember = (path: string, previous = false) => {
    if (!previous) listedPaths.add(path);
    if (filter?.wanted.has(path)) paths.add(path);
  };
  const next = (more: boolean, page: number) => {
    if (!more) return null;
    if (!filter || paths.size < filter.wanted.size) return String(page + 1);
    stopped = true;
    return null;
  };
  let listed = 0;
  const result = await collect(async (cursor) => {
    if (filter && !filter.takeRead()) {
      stopped = true;
      return { items: [], next: null };
    }
    const page = Number(cursor || "1");
    if (ctx.gitlab) {
      const params = { per_page: "100", page: String(page) };
      const { data, headers } = await gitlabDiffPage(ctx, params, sha);
      for (const raw of list(data)) {
        const row = object(raw);
        remember(
          text(row.deleted_file ? row.old_path : row.new_path, "change.path"),
        );
        if (row.renamed_file) remember(text(row.old_path, "change.path"), true);
      }
      return {
        items: [],
        next: next(hasNextPage(headers, true), page),
      };
    }
    if (ctx.github) {
      const { row: commit, more } = await githubCommitPage(ctx, sha, page);
      const files = list(commit.files);
      listed += files.length;
      for (const raw of files) {
        const row = object(raw);
        remember(text(row.filename, "change.path"));
        if (row.status === "renamed")
          remember(text(row.previous_filename, "change.path"), true);
      }
      return {
        items: [],
        next: next(more, page),
      };
    }
    const { entries, more } = await azureCommitChanges(ctx, sha, page);
    for (const { file } of entries) {
      remember(file.path);
      if (file.previousPath && /rename/i.test(file.status))
        remember(file.previousPath, true);
    }
    return {
      items: [],
      next: next(more, page),
    };
  });
  // GitLab's diff limit can silently omit entries. Positive matches are
  // useful; absence cannot prove an older commit was the last touch.
  return {
    paths,
    listedPaths: stopped || result.truncated ? undefined : listedPaths,
    complete:
      !ctx.gitlab &&
      !stopped &&
      !result.truncated &&
      !(ctx.github && listed >= 3000),
  };
}
