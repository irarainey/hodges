import type { Credentials } from "../../contracts/account";
import {
  type FileComment,
  isInlineCommentRevision,
} from "../../contracts/inline-comments";
import { recordCommentCount } from "../../observability/host-diagnostics";
import type { RepositoryGrant } from "../../repository/address";
import { RepositoryError, StaleFileDiffError } from "../../repository/errors";
import { isRecord, object, type PullContext, pullContext } from "../context";
import { type AzureIterations, fileSource } from "../revision";
import { azureFileComments } from "./azure";
import { githubThreadStatus } from "./github-status";
import { commentPages } from "./pages";
import { githubPositions, gitlabComments } from "./providers";

export { readPullComments } from "./pull-comments";

const invalid = () =>
  new RepositoryError("The provider returned unexpected inline comment data.");
const stale = () =>
  new StaleFileDiffError(
    "The PR revision has changed. Refresh the diff to read inline comments.",
  );

export async function readInlineComments(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  revision: string,
  lifetime?: AbortSignal,
): Promise<FileComment[]> {
  if (!isInlineCommentRevision(revision))
    throw new RepositoryError("Invalid inline comment revision.");
  const timeout = AbortSignal.timeout(30_000);
  const signal = lifetime ? AbortSignal.any([lifetime, timeout]) : timeout;
  try {
    const ctx = await pullContext(grant, credentials, number, signal);
    const { comments } = await inlineCommentsInContext(
      ctx,
      number,
      signal,
      revision,
    );
    recordCommentCount(
      "unplacedComments",
      comments.filter((comment) => "unplaced" in comment).length,
    );
    return comments;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}

export async function inlineCommentsInContext(
  ctx: PullContext,
  number: number,
  signal: AbortSignal,
  expectedRevision?: string,
) {
  const history: AzureIterations = new Map();
  const source = await fileSource(ctx, history);
  const { after, iteration, revision } = source;
  signal.throwIfAborted();
  if (
    !isInlineCommentRevision(revision) ||
    (expectedRevision !== undefined && expectedRevision !== revision) ||
    typeof after !== "string"
  )
    throw stale();
  const { github, gitlab } = ctx;
  const endpoint = github ? "comments" : gitlab ? "discussions" : "threads";
  const url = new URL(`${ctx.root.href}/${number}/${endpoint}`);
  if (!github && !gitlab) {
    const comments = await azureFileComments(
      ctx,
      signal,
      url,
      iteration,
      history,
      !!expectedRevision,
    );
    signal.throwIfAborted();
    return { comments, head: after };
  }
  let project: (rows: unknown[]) => Iterable<FileComment>;
  if (github) {
    project = githubPositions(after);
    url.searchParams.set("sort", "created");
    url.searchParams.set("direction", "asc");
  } else {
    const refs = ctx.pr.diff_refs;
    if (!isRecord(refs)) throw invalid();
    project = (rows) => gitlabComments(rows, refs);
  }
  const { collect, result } = commentPages<FileComment>(ctx, signal);
  await collect(url, project);
  // GitHub line positions can change during pagination even on the same head.
  if (github) {
    const pr = object((await ctx.read("")).data, "pull");
    if (
      pr.number !== number ||
      (await fileSource({ ...ctx, pr })).revision !== revision
    )
      throw stale();
    if (expectedRevision) await githubThreadStatus(ctx, result, signal);
  }
  signal.throwIfAborted();
  return { comments: [...result.values()], head: after };
}
