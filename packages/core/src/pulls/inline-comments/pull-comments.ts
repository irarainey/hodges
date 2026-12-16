import type { Credentials } from "../../contracts/account";
import {
  isPullComment,
  type PullComment,
} from "../../contracts/inline-comments";
import { recordCommentCount } from "../../observability/host-diagnostics";
import type { RepositoryGrant } from "../../repository/address";
import { isRecord, type PullContext, pullContext } from "../context";
import { commentPages } from "./pages";
import { azureThreadComments, gitlabNote, positive } from "./posted";

function* githubComments(rows: unknown[], review: boolean) {
  for (const row of rows) {
    if (
      !isRecord(row) ||
      !isRecord(row.user) ||
      !positive(row.id) ||
      (review && row.state === "PENDING")
    )
      continue;
    const comment = {
      id: `${review ? "review" : "issue"}:${row.id}`,
      author: row.user.login,
      createdAt: review ? row.submitted_at : row.created_at,
      body: row.body,
    };
    if (isPullComment(comment)) yield comment;
  }
}

function generalNote(row: unknown) {
  return (
    isRecord(row) &&
    row.position == null &&
    (row.noteable_type == null || row.noteable_type === "MergeRequest") &&
    (row.type == null || row.type === "DiscussionNote" || row.type === "Note")
  );
}

function* gitlabDiscussions(rows: unknown[]) {
  for (const discussion of rows) {
    if (!isRecord(discussion) || !Array.isArray(discussion.notes)) continue;
    const root = discussion.notes[0];
    if (!generalNote(root) || root.system === true) continue;
    for (const row of discussion.notes) {
      const comment = generalNote(row) && gitlabNote(row, root.id);
      if (comment) yield comment;
    }
  }
}

function* azureDiscussions(rows: unknown[]) {
  for (const thread of rows) {
    if (
      !isRecord(thread) ||
      (thread.threadContext != null &&
        (!isRecord(thread.threadContext) ||
          Object.values(thread.threadContext).some(
            (value) => value != null,
          ))) ||
      (isRecord(thread.pullRequestThreadContext) &&
        (thread.pullRequestThreadContext.changeTrackingId ||
          thread.pullRequestThreadContext.trackingCriteria != null))
    )
      continue;
    yield* azureThreadComments(thread);
  }
}

export async function readPullComments(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  lifetime: AbortSignal,
) {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(30_000)]);
  try {
    const ctx = await pullContext(grant, credentials, number, signal);
    const comments = await pullCommentsInContext(ctx, number, signal);
    recordCommentCount("discussionComments", comments.length);
    return comments;
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}

export async function pullCommentsInContext(
  ctx: PullContext,
  number: number,
  signal: AbortSignal,
) {
  const { collect, result } = commentPages<PullComment>(ctx, signal);
  const url = (resource: string) =>
    new URL(`${ctx.root.href}/${number}/${resource}`);
  if (ctx.github) {
    await collect(new URL(`issues/${number}/comments`, ctx.root), (rows) =>
      githubComments(rows, false),
    );
    await collect(url("reviews"), (rows) => githubComments(rows, true));
  } else if (ctx.gitlab) {
    await collect(url("discussions"), gitlabDiscussions);
  } else {
    await collect(url("threads?api-version=7.1"), azureDiscussions);
  }
  signal.throwIfAborted();
  return [...result.values()].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
}
