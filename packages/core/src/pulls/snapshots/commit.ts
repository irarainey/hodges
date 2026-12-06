import type { CacheScope } from "../../cache/sqlite-store";
import type { Credentials } from "../../contracts/account";
import type { CommitFileList } from "../../contracts/commit-files";
import { reviewPatchChars } from "../../diff/preview";
import type { RepositoryGrant } from "../../repository/address";
import { RepositoryError } from "../../repository/errors";
import { gitlabCommitUrl } from "../../repository/gitlab-urls";
import { isGitObjectId } from "../../repository/object-id";
import { azureComparison } from "../changed-files";
import { commitFileCounts } from "../commit-file-counts";
import { githubCommitFailure, githubCommitPage } from "../commit-pages";
import { azureCommitChanges, changedCommitPaths } from "../commit-paths";
import {
  type DetailList,
  invalid,
  list,
  object,
  type PullDetails,
  pullContext,
  text,
} from "../context";
import { githubFile } from "../github-files";
import { gitlabFiles, verifyGitlabCommitListing } from "../gitlab-diffs";
import { queueStamp } from "../list/item";
import { stampAtRevision } from "../list/review-stamp";
import { collect } from "../pagination";
import { fileSource } from "../revision";
import { displayListing } from "./display-listing";
import type { ProviderFile } from "./patches";
import { pullCommits } from "./pull";

async function commitContext(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  commit: unknown,
  signal: AbortSignal,
  cache?: CacheScope,
) {
  if (!isGitObjectId(commit)) throw new RepositoryError("Invalid commit ID.");
  const ctx = await pullContext(
    grant,
    credentials,
    number,
    signal,
    undefined,
    cache,
  );
  const source = await fileSource(ctx);
  const isHead = source.after === commit;
  const known = isHead
    ? undefined
    : displayListing(ctx, source, cache, grant.url, number)?.details?.commits;
  if (
    !isHead &&
    !known?.items.some((row) => row.id === commit) &&
    ((known && !known.truncated) ||
      !(await pullCommits(ctx, commit)).items.length)
  )
    throw new RepositoryError(
      "This commit is not listed on the pull request. Refresh the pull request details.",
    );
  signal.throwIfAborted();
  return { ctx, source, isHead, sha: commit };
}

export async function readCommitFiles(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  commit: unknown,
  signal: AbortSignal,
  cache?: CacheScope,
): Promise<CommitFileList> {
  const { ctx, sha } = await commitContext(
    grant,
    credentials,
    number,
    commit,
    signal,
    cache,
  );
  const saved = cache && commitFileCounts(cache, grant.url, number, ctx.root);
  const hit = saved?.files(sha);
  if (hit && ctx.immutable) {
    const proof = ctx.immutable.check(sha);
    await (ctx.github ? proof.catch(githubCommitFailure) : proof);
    signal.throwIfAborted();
    return hit;
  }
  const { paths, complete } = await changedCommitPaths(ctx, sha);
  signal.throwIfAborted();
  const files = { paths: [...paths], mayBeIncomplete: !complete };
  saved?.saveFiles(sha, files);
  return files;
}

export async function readCommitSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  sha: string,
  signal: AbortSignal,
  cache?: CacheScope,
) {
  const { ctx, source, isHead } = await commitContext(
    grant,
    credentials,
    number,
    sha,
    signal,
    cache,
  );
  let message = "";
  let entries: DetailList<ProviderFile>;
  let stats: unknown;
  let canSavePaths = true;
  if (ctx.github) {
    entries = await collect(async (cursor) => {
      const page = Number(cursor || "1");
      const { row, more } = await githubCommitPage(ctx, sha, page);
      if (page === 1) message = text(object(row.commit).message);
      return {
        items: list(row.files).map((file) => ({
          ...githubFile(object(file), page, reviewPatchChars),
          before: Array.isArray(row.parents)
            ? object(row.parents[0] ?? {}).sha
            : undefined,
          after: sha,
        })),
        next: more ? String(page + 1) : null,
      };
    });
    // GitHub stops returning files after 3,000, even without a next-page link.
    if (entries.items.length >= 3000) entries.truncated = true;
  } else if (ctx.gitlab) {
    const meta = async () => {
      const row = object((await ctx.get(gitlabCommitUrl(ctx.root, sha))).data);
      if (row.id !== sha) return invalid("commit.id");
      const parents = list(row.parent_ids);
      if (!parents.every(isGitObjectId)) return invalid();
      const totals = object(row.stats ?? {});
      return {
        message: text(row.message, "commit.message"),
        parents,
        stats: {
          additions:
            typeof totals.additions === "number" ? totals.additions : undefined,
          deletions:
            typeof totals.deletions === "number" ? totals.deletions : undefined,
        },
      };
    };
    const info = await (ctx.immutable?.read(sha, "gitlab-metadata", meta) ??
      meta());
    message = info.message;
    const [parent] = info.parents;
    entries = await gitlabFiles(ctx, parent, sha, {
      patchChars: reviewPatchChars,
      commit: sha,
    });
    stats = info.stats;
    verifyGitlabCommitListing(entries, stats, false);
  } else {
    const meta = async () => {
      const url = new URL(`commits/${sha}`, ctx.root);
      url.searchParams.set("api-version", "7.1");
      const row = object((await ctx.get(url)).data);
      if (row.commitId !== sha) return invalid();
      const parents = list(row.parents);
      if (!parents.every(isGitObjectId)) return invalid();
      return { message: text(row.comment), parents };
    };
    const info = await (ctx.immutable?.read(sha, "azure-metadata", meta) ??
      meta());
    message = info.message;
    // Azure's first-parent merge diff isn't necessarily its commit changes list.
    canSavePaths = info.parents.length <= 1;
    const [parent] = info.parents;
    if (parent !== undefined) {
      entries = await azureComparison(ctx, parent, sha, false);
    } else {
      // A root commit has no base revision: all its file contents are additions.
      entries = await collect(async (cursor) => {
        const page = Number(cursor || "1");
        const changes = await azureCommitChanges(ctx, sha, page);
        return {
          items: changes.entries,
          next: changes.more ? String(page + 1) : null,
        };
      });
    }
  }
  const details: PullDetails = {
    title: `Commit ${sha}`,
    description: message,
    commits: { items: [], truncated: false },
    files: {
      items: entries.items.map((entry) => entry.file),
      truncated: entries.truncated,
    },
    revision: sha,
  };
  signal.throwIfAborted();
  if (cache && canSavePaths) {
    commitFileCounts(cache, grant.url, number, ctx.root).saveFiles(sha, {
      paths: [...new Set(entries.items.map((entry) => entry.file.path))],
      mayBeIncomplete: !!ctx.gitlab || entries.truncated,
    });
  }
  async function verifyHead() {
    if (ctx.gitlab) verifyGitlabCommitListing(entries, stats, true);
    const current = { ...ctx, pr: object((await ctx.read("")).data) };
    const now = await fileSource(current);
    const stamp = (pr: typeof ctx.pr) =>
      stampAtRevision(
        grant.url,
        source.revision,
        queueStamp(pr, ctx.github, source.revision),
      );
    if (
      now.after !== source.after ||
      now.revision !== source.revision ||
      now.iteration !== source.iteration ||
      stamp(current.pr) !== stamp(ctx.pr) ||
      (!isGitObjectId(source.after) &&
        !(await pullCommits(current, sha)).items.length)
    )
      throw new RepositoryError(
        "The PR changed during the commit review. Refresh and try again.",
      );
  }
  return {
    details,
    entries: entries.items,
    ctx,
    resolveEntry: undefined,
    prRevision: source.revision,
    isHead,
    verifyHead,
  };
}
