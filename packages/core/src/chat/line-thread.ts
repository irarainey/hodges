import { createHash } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { ReviewChatRequest } from "../contracts/chat";
import { readFileChangeSource } from "../diff/file-change";
import type { FilePatch } from "../diff/patch";
import { isRecord, type PullContext } from "../pulls/context";
import type { RepositoryGrant } from "../repository/address";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryError } from "../repository/errors";
import { isComparisonRevision, isGitObjectId } from "../repository/object-id";
import {
  type ChatContext,
  chatKind,
  type StoredChat,
  view,
} from "./conversation";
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
  const { path, revision, fingerprint } = op.selection;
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
  return storeLineThread(
    store,
    grant.url,
    number,
    signal,
    op,
    file,
    {
      head:
        ctx.github && isRecord(ctx.pr.head) && isGitObjectId(ctx.pr.head.sha)
          ? ctx.pr.head.sha
          : file.commits?.after,
      needsContents: ctx.github && !githubPullPatch,
      ...(githubPullPatch && { githubPullPatch: true }),
    },
    ctx.github ? (saved) => confirmGithubLineAccess(ctx, saved) : undefined,
  );
}

export async function storeLineThread(
  store: CacheScope,
  url: string,
  subject: number | string,
  signal: AbortSignal,
  op: Extract<ReviewChatRequest, { action: "lines" }>,
  file: FilePatch,
  context: Pick<ChatContext, "head" | "needsContents" | "branchSource"> & {
    githubPullPatch?: true;
  },
  confirm?: (saved: StoredChat) => Promise<void>,
) {
  const kind = chatKind(subject);
  const { path, revision, fingerprint, side, start, end } = op.selection;
  const { label, evidence } = lineEvidence(file, op.selection);
  if (typeof subject === "string" && JSON.stringify(evidence).length > 32_000)
    throw new RepositoryError("Select a smaller range of lines to explain.");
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
    await confirm?.(saved);
    signal.throwIfAborted();
    return view(id, saved);
  }
  const chat: StoredChat = {
    ...context,
    ...(typeof subject === "string" && { filePath: path }),
    label,
    evidence,
    lineRevision: revision,
    model: op.model,
    updatedAt: Date.now(),
    turns: [],
  };
  store.set(url, kind, id, chat);
  return view(id, chat);
}
