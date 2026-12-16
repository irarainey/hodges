import { createHash } from "node:crypto";
import { withSourceReadPhase } from "../observability/source-read-metrics";
import { RepositoryError, ReviewSupersededError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import { commitTime } from "./commit-time";
import {
  invalid,
  isRecord,
  list,
  object,
  type PullContext,
  type PullDetails,
  text,
} from "./context";
import { queueStamp } from "./list/item";
import { stampAtRevision } from "./list/review-stamp";

// Use the source tip, not a commit message or the last row of a paginated list.
// Include the comparison base so a retargeted PR cannot reuse old file ratings.
function revision(head: unknown, base: unknown) {
  return typeof head === "string" && head
    ? JSON.stringify([head, typeof base === "string" ? base : null])
    : undefined;
}

export interface FileSource {
  committedAt?: number;
  before?: unknown;
  after?: unknown;
  iteration?: number;
  revision?: string;
}

export type AzureIterations = Map<number, { head: string; base?: string }>;

export async function fileSource(
  { github, gitlab, pr, read }: PullContext,
  history?: AzureIterations,
): Promise<FileSource> {
  if (gitlab) {
    const refs = pr.diff_refs;
    if (
      !isRecord(refs) ||
      !isGitObjectId(refs.base_sha) ||
      !isGitObjectId(refs.head_sha) ||
      refs.head_sha !== pr.sha
    )
      throw new RepositoryError(
        "GitLab has not supplied the diff for the current merge request revision. Refresh and try again.",
      );
    return {
      before: refs.base_sha,
      after: refs.head_sha,
      revision: revision(refs.head_sha, refs.base_sha),
    };
  }
  if (github || pr.supportsIterations === false) {
    const before = github
      ? isRecord(pr.base) && pr.base.sha
      : text(
          object(pr.lastMergeTargetCommit, "revision.base").commitId,
          "revision.base",
        );
    const after = github
      ? isRecord(pr.head) && pr.head.sha
      : text(
          object(pr.lastMergeSourceCommit, "revision.head").commitId,
          "revision.head",
        );
    return { before, after, revision: revision(after, before) };
  }
  return latestIteration((await read("/iterations")).data, history);
}

export function latestIteration(
  data: unknown,
  history?: AzureIterations,
): FileSource {
  const iterations = list(object(data, "iterations").value, "iterations");
  let latest = 0;
  let committedAt: number | undefined;
  let before: unknown, after: unknown;
  for (const row of iterations) {
    const iteration = object(row, "iterations");
    const id = iteration.id;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)
      return invalid("iteration.id");
    const source = isRecord(iteration.sourceRefCommit)
      ? iteration.sourceRefCommit.commitId
      : undefined;
    const base = isRecord(iteration.commonRefCommit)
      ? iteration.commonRefCommit.commitId
      : undefined;
    if (history && isGitObjectId(source))
      history.set(id, {
        head: source,
        base: isGitObjectId(base) ? base : undefined,
      });
    if (id > latest) {
      latest = id;
      committedAt = commitTime(iteration.sourceRefCommit);
      before = base;
      after = source;
    }
  }
  if (!latest)
    throw new RepositoryError(
      "Azure DevOps did not return an iteration for this pull request.",
    );
  return {
    before,
    after,
    iteration: latest,
    ...(committedAt !== undefined && { committedAt }),
    revision: revision(after, before) ?? JSON.stringify(["iteration", latest]),
  };
}

export function descriptionKey({
  revision,
  title,
  description,
}: Pick<PullDetails, "revision" | "title" | "description">) {
  if (!revision || !description.trim()) return;
  return createHash("sha256")
    .update(JSON.stringify([revision, title, description]))
    .digest("hex");
}

export async function verifyDescriptionSource(
  ctx: PullContext,
  details: PullDetails,
  signal: AbortSignal,
) {
  const wording = await withSourceReadPhase("freshness", () =>
    currentReviewWording(ctx, details, signal),
  );
  if (
    wording.title !== details.title ||
    wording.description !== details.description
  )
    throw new ReviewSupersededError();
}

export async function currentReviewWording(
  ctx: PullContext,
  details: PullDetails,
  signal: AbortSignal,
) {
  const pr = object((await ctx.read("")).data);
  const body = ctx.github ? "body" : "description";
  const verified = (stamp?: string) =>
    stampAtRevision(ctx.root.href, details.revision, stamp);
  // Only the wording may change; a retarget can leave the source head untouched.
  if (
    verified(
      queueStamp(
        { ...pr, title: details.title, [body]: details.description },
        ctx.github,
        details.revision,
      ),
    ) !== verified(details.queueStamp) ||
    (await fileSource({ ...ctx, pr })).revision !== details.revision
  )
    throw new ReviewSupersededError();
  signal.throwIfAborted();
  return {
    title: text(pr.title, "pull.title"),
    description: text(pr[body] ?? "", "pull.description"),
    queueStamp: queueStamp(pr, ctx.github, details.revision),
  };
}

// Do not bind durable data to a branch name, an incomplete revision, or an
// Azure PR's possibly lagging lastMergeSourceCommit alone.
export function sourceStamp(ctx: PullContext, source: FileSource) {
  const { pr, github, gitlab } = ctx;
  if (![source.before, source.after].every(isGitObjectId)) return;
  if (
    !github &&
    source.iteration &&
    (!isRecord(pr.lastMergeSourceCommit) ||
      pr.lastMergeSourceCommit.commitId !== source.after)
  )
    return;
  return createHash("sha256")
    .update(
      JSON.stringify([
        ctx.root.href,
        github ? pr.number : gitlab ? pr.iid : pr.pullRequestId,
        github && isRecord(pr.base) && isRecord(pr.base.repo)
          ? pr.base.repo.id
          : undefined,
        source.revision,
        source.iteration,
        queueStamp(pr, github),
        github ? pr.body : pr.description,
        // GitHub updates its timestamp for discussion activity as well as code.
        github ? undefined : gitlab ? pr.state : pr.status,
        pr.commits,
        gitlab ? pr.changes_count : pr.changed_files,
      ]),
    )
    .digest("hex");
}

// Unlike a patch or description witness, this key only identifies the two
// listings. Wording, votes and timestamps are read from the live PR on open.
export function listingStamp(ctx: PullContext, source: FileSource) {
  const { pr, github } = ctx;
  return JSON.stringify([
    ctx.root.href,
    source.before,
    source.after,
    source.iteration,
    github && isRecord(pr.base) && isRecord(pr.base.repo)
      ? pr.base.repo.id
      : undefined,
    github && isRecord(pr.base) ? pr.base.ref : pr.targetRefName,
    !github && isRecord(pr.lastMergeTargetCommit)
      ? pr.lastMergeTargetCommit.commitId
      : undefined,
    pr.commits,
    pr.changed_files,
  ]);
}

export async function verifySource(
  ctx: PullContext,
  stamp: string,
  signal: AbortSignal,
) {
  const current = {
    ...ctx,
    pr: ctx.readMetadata
      ? await ctx.readMetadata()
      : object((await ctx.read("")).data),
  };
  if (sourceStamp(current, await fileSource(current)) !== stamp)
    throw new RepositoryError(
      "The PR changed during this read. Refresh and try again.",
    );
  signal.throwIfAborted();
}
