import { azureFileEntries } from "./changed-files";
import { invalid, list, object, type PullContext, text } from "./context";
import { gitlabDiffPage } from "./gitlab-diffs";
import { collect, hasNextPage } from "./pagination";

// Only paths are retained. The SHA is from the PR's verified commit listing.
export async function changedCommitPaths(
  ctx: PullContext,
  sha: string,
  wanted: ReadonlySet<string>,
  takeRead: () => boolean,
) {
  const paths = new Set<string>();
  let stopped = false;
  const remember = (path: string) => {
    if (wanted.has(path)) paths.add(path);
  };
  let listed = 0;
  const result = await collect(async (cursor) => {
    if (!takeRead()) {
      stopped = true;
      return { items: [], next: null };
    }
    const page = Number(cursor || "1");
    const params = { per_page: "100", page: String(page) };
    if (ctx.gitlab) {
      const { data, headers } = await gitlabDiffPage(ctx, params, sha);
      for (const raw of list(data)) {
        const row = object(raw);
        remember(
          text(row.deleted_file ? row.old_path : row.new_path, "change.path"),
        );
        if (row.renamed_file) remember(text(row.old_path, "change.path"));
      }
      return {
        items: [],
        next:
          paths.size < wanted.size && hasNextPage(headers, true)
            ? String(page + 1)
            : null,
      };
    }
    if (ctx.github) {
      const url = new URL(`commits/${sha}`, ctx.root);
      url.search = new URLSearchParams(params).toString();
      const { data, headers } = await ctx.get(url);
      const commit = object(data);
      if (commit.sha !== sha) return invalid("commit.id");
      const files = list(commit.files);
      listed += files.length;
      for (const raw of files) {
        const row = object(raw);
        remember(text(row.filename, "change.path"));
        if (row.status === "renamed")
          remember(text(row.previous_filename, "change.path"));
      }
      return {
        items: [],
        next:
          paths.size < wanted.size && hasNextPage(headers)
            ? String(page + 1)
            : null,
      };
    }
    const url = new URL(`commits/${sha}/changes`, ctx.root);
    url.search = new URLSearchParams({
      "api-version": "7.1",
      top: "100",
      skip: String((page - 1) * 100),
    }).toString();
    const changes = list(object((await ctx.get(url)).data).changes);
    for (const { file } of azureFileEntries(
      changes,
      undefined,
      sha,
      "commit-changes",
    )) {
      remember(file.path);
      if (file.previousPath && /rename/i.test(file.status))
        remember(file.previousPath);
    }
    return {
      items: [],
      next:
        paths.size < wanted.size && changes.length === 100
          ? String(page + 1)
          : null,
    };
  });
  // GitLab's diff limit can silently omit entries. Positive matches are
  // useful; absence cannot prove an older commit was the last touch.
  return {
    paths,
    complete:
      !ctx.gitlab &&
      !stopped &&
      !result.truncated &&
      !(ctx.github && listed >= 3000),
  };
}
