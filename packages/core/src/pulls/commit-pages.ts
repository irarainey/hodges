import { RepositoryAccessError, RepositoryError } from "../repository/errors";
import { gitlabCommitUrl } from "../repository/gitlab-urls";
import { isGitObjectId } from "../repository/object-id";
import { invalid, list, object, type PullContext, text } from "./context";
import { hasNextPage } from "./pagination";

export function azureCommitMetadata(ctx: PullContext, sha: string) {
  const load = async () => {
    const url = new URL(`commits/${sha}`, ctx.root);
    url.searchParams.set("api-version", "7.1");
    const row = object((await ctx.get(url)).data);
    if (row.commitId !== sha) return invalid("commit.id");
    const parents = list(row.parents);
    if (!parents.every(isGitObjectId)) return invalid("commit.id");
    return { message: text(row.comment), parents };
  };
  return ctx.immutable?.read(sha, "azure-metadata", load) ?? load();
}

// Keep Git fields used by Hodges, not provider profiles, signatures, links or headers.
function fields(row: Record<string, unknown>, keys: string[]) {
  const result: Record<string, string | boolean | number> = {};
  for (const key of keys) {
    const value = row[key];
    if (
      typeof value === "string" ||
      typeof value === "boolean" ||
      typeof value === "number"
    )
      result[key] = value;
  }
  return result;
}

export function githubCommitFailure(error: unknown): never {
  if (
    (error instanceof RepositoryAccessError && error.status === 403) ||
    (error instanceof RepositoryError && error.status === 404)
  )
    throw new RepositoryError(
      "GitHub could not read this commit. Check that the repository credential has Contents: Read-only permission.",
      error.status,
      { cause: error },
    );
  throw error;
}

export async function githubCommitPage(
  ctx: PullContext,
  sha: string,
  page: number,
) {
  const load = async () => {
    const url = new URL(`commits/${sha}`, ctx.root);
    url.search = new URLSearchParams({
      per_page: "100",
      page: String(page),
    }).toString();
    const { data, headers } = await ctx.get(url);
    const row = object(data);
    if (row.sha !== sha) return invalid("commit.id");
    const files = list(row.files).map((raw) => {
      const file = object(raw);
      text(file.filename, "change.path");
      return fields(file, [
        "filename",
        "previous_filename",
        "status",
        "sha",
        "additions",
        "deletions",
        "patch",
      ]);
    });
    return {
      row: {
        sha,
        files,
        commit: row.commit && fields(object(row.commit), ["message"]),
        parents: Array.isArray(row.parents)
          ? row.parents.map((p) => fields(object(p), ["sha"]))
          : undefined,
      },
      more: hasNextPage(headers),
    };
  };
  return (
    ctx.immutable?.read(sha, `github-files:${page}`, load) ?? load()
  ).catch(githubCommitFailure);
}

export function gitlabDiffRows(data: unknown) {
  return list(data).map((raw) => {
    const row = object(raw);
    text(row.new_path, "change.path");
    text(row.old_path, "change.path");
    return fields(row, [
      "old_path",
      "new_path",
      "new_file",
      "deleted_file",
      "renamed_file",
      "a_mode",
      "b_mode",
      "collapsed",
      "too_large",
      "diff",
    ]);
  });
}

export async function gitlabCommitDiffPage(
  ctx: PullContext,
  sha: string,
  params: Record<string, string>,
) {
  const url = gitlabCommitUrl(ctx.root, sha);
  url.pathname += "/diff";
  url.search = new URLSearchParams(params).toString();
  const load = async () => {
    const { data, headers } = await ctx.get(url);
    return {
      items: gitlabDiffRows(data),
      more: hasNextPage(headers, true),
      total: headers.get("x-total"),
    };
  };
  const page = await (ctx.immutable?.read(sha, url.href, load) ?? load());
  const headers = new Headers();
  if (page.more) headers.set("x-next-page", String(Number(params.page) + 1));
  if (page.total && /^\d+$/.test(page.total))
    headers.set("x-total", page.total);
  return { data: page.items, headers };
}
