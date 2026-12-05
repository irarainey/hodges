import type { Credentials } from "../../contracts/account";
import { reviewPatchChars } from "../../diff/preview";
import type { RepositoryGrant } from "../../repository/address";
import { RepositoryError } from "../../repository/errors";
import { gitlabCommitUrl } from "../../repository/gitlab-urls";
import { isGitObjectId } from "../../repository/object-id";
import {
  azureComparison,
  azureFileEntries,
  githubFile,
} from "../changed-files";
import {
  type DetailList,
  invalid,
  list,
  object,
  type PullDetails,
  pullContext,
  text,
} from "../context";
import { gitlabFiles, verifyGitlabCommitListing } from "../gitlab-diffs";
import { queueStamp } from "../list/item";
import { collect } from "../pagination";
import { fileSource } from "../revision";
import type { ProviderFile } from "./patches";
import { pullCommits } from "./pull";

export async function readCommitSnapshot(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  sha: string,
  signal: AbortSignal,
) {
  const ctx = await pullContext(grant, credentials, number, signal);
  const source = await fileSource(ctx);
  const isHead = source.after === sha;
  if (!isHead && !(await pullCommits(ctx, sha)).items.length)
    throw new RepositoryError(
      "This commit is not listed on the pull request. Refresh the pull request details.",
    );
  const url = new URL(`commits/${sha}`, ctx.root);
  let message = "";
  let entries: DetailList<ProviderFile>;
  let stats: unknown;
  if (ctx.github) {
    entries = await collect(async (cursor) => {
      const page = Number(cursor || "1");
      url.search = new URLSearchParams({
        per_page: "100",
        page: String(page),
      }).toString();
      const { data, headers } = await ctx.get(url).catch((error: unknown) => {
        if (
          error instanceof RepositoryError &&
          (error.status === 403 || error.status === 404)
        )
          throw new RepositoryError(
            "GitHub could not read this commit. Check that the repository credential has Contents: Read-only permission.",
            error.status,
            { cause: error },
          );
        throw error;
      });
      const row = object(data);
      if (row.sha !== sha) return invalid();
      if (page === 1) message = text(object(row.commit).message);
      return {
        items: list(row.files).map((file) => ({
          ...githubFile(object(file), page, reviewPatchChars),
          before: Array.isArray(row.parents)
            ? object(row.parents[0] ?? {}).sha
            : undefined,
          after: sha,
        })),
        next: headers.get("link")?.includes('rel="next"')
          ? String(page + 1)
          : null,
      };
    });
    // GitHub stops returning files after 3,000, even without a next-page link.
    if (entries.items.length >= 3000) entries.truncated = true;
  } else if (ctx.gitlab) {
    const row = object((await ctx.get(gitlabCommitUrl(ctx.root, sha))).data);
    if (row.id !== sha) return invalid("commit.id");
    message = text(row.message, "commit.message");
    const [parent] = list(row.parent_ids);
    if (parent !== undefined && !isGitObjectId(parent)) return invalid();
    entries = await gitlabFiles(
      ctx,
      parent,
      sha,
      undefined,
      reviewPatchChars,
      sha,
    );
    stats = row.stats;
    verifyGitlabCommitListing(entries, stats, false);
  } else {
    url.searchParams.set("api-version", "7.1");
    const row = object((await ctx.get(url)).data);
    if (row.commitId !== sha) return invalid();
    message = text(row.comment);
    const [parent] = list(row.parents);
    if (parent !== undefined) {
      if (!isGitObjectId(parent)) return invalid();
      entries = await azureComparison(ctx, parent, sha, false);
    } else {
      // A root commit has no base revision: all its file contents are additions.
      entries = await collect(async (cursor) => {
        const changesUrl = new URL(`commits/${sha}/changes`, ctx.root);
        changesUrl.search = new URLSearchParams({
          "api-version": "7.1",
          top: "100",
          skip: cursor || "0",
        }).toString();
        const changes = list(object((await ctx.get(changesUrl)).data).changes);
        return {
          items: azureFileEntries(changes, undefined, sha, "commit-changes"),
          next:
            changes.length === 100
              ? String(Number(cursor) + changes.length)
              : null,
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
  async function verifyHead() {
    if (ctx.gitlab) verifyGitlabCommitListing(entries, stats, true);
    const current = { ...ctx, pr: object((await ctx.read("")).data) };
    const now = await fileSource(current);
    if (
      now.after !== source.after ||
      now.revision !== source.revision ||
      now.iteration !== source.iteration ||
      queueStamp(current.pr, ctx.github) !== queueStamp(ctx.pr, ctx.github) ||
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
