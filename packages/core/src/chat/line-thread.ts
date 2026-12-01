import { createHash } from "node:crypto";
import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { ReviewChatRequest } from "../contracts/chat";
import { readFileChange } from "../diff/file-change";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { chatKind, type StoredChat, view } from "./conversation";
import { lineEvidence } from "./line-explanation";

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
  const file = await readFileChange(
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
  if (saved) return view(id, saved);
  const chat: StoredChat = {
    label,
    evidence,
    lineRevision: revision,
    model: op.model,
    head: file.commits?.after,
    needsContents: false,
    updatedAt: Date.now(),
    turns: [],
  };
  store.set(url, kind, id, chat);
  return view(id, chat);
}
