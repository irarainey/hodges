import { createHash } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { ReviewChatRequest } from "../contracts/chat";
import { readFileChangeSource } from "../diff/file-change";
import { isRecord, type PullContext } from "../pulls/context";
import type { RepositoryGrant } from "../repository/address";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryError } from "../repository/errors";
import { isComparisonRevision, isGitObjectId } from "../repository/object-id";
import { chatKind, type StoredChat, view } from "./conversation";
import { lineEvidence } from "./line-explanation";

export async function confirmGithubLineAccess(
  ctx: PullContext,
  chat: StoredChat,
) {
  // Older line chats marked even reconstructed diffs as needsContents: false.
  // Only a positively identified PR patch can use PR-read permission alone.
  if (chat.lineRevision && chat.githubPullPatch && !chat.needsContents) return;
  const head: unknown = isComparisonRevision(chat.lineRevision)
    ? JSON.parse(chat.lineRevision)[0]
    : undefined;
  await confirmCommitRead(ctx, ctx.root, chat.head ?? head);
}

export async function openLineThread(
  store: CacheScope,
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
  op: Extract<ReviewChatRequest, { action: "lines" }>,
) {
  const url = grant.url,
    kind = chatKind(number);
  const { path, revision, fingerprint, side, start, end } = op.selection;
  const {
    change: file,
    ctx,
    githubPullPatch,
  } = await readFileChangeSource(
    grant,
    credentials,
    number,
    path,
    signal,
    store,
  );
  if (
    file.kind !== "patch" ||
    file.fingerprint !== fingerprint ||
    file.revision !== revision
  )
    throw new RepositoryError(
      "The diff has changed. Refresh the PR and select the lines again.",
    );
  const { label, evidence } = lineEvidence(file, op.selection);
  const id = createHash("sha256")
    .update(
      JSON.stringify([
        "lines",
        path,
        revision,
        fingerprint,
        side,
        start,
        end,
        op.model,
      ]),
    )
    .digest("hex");
  signal.throwIfAborted();
  const saved = store.get<StoredChat>(url, kind, id);
  if (saved) {
    if (ctx.github) await confirmGithubLineAccess(ctx, saved);
    signal.throwIfAborted();
    return view(id, saved);
  }
  const chat: StoredChat = {
    label,
    evidence,
    lineRevision: revision,
    model: op.model,
    head:
      ctx.github && isRecord(ctx.pr.head) && isGitObjectId(ctx.pr.head.sha)
        ? ctx.pr.head.sha
        : file.commits?.after,
    needsContents: ctx.github && !githubPullPatch,
    ...(githubPullPatch && { githubPullPatch: true }),
    updatedAt: Date.now(),
    turns: [],
  };
  store.set(url, kind, id, chat);
  return view(id, chat);
}
