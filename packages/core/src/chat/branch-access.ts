import { branchSource, branchWitnesses } from "../branches/chat-contexts";
import {
  branchTips,
  pinnedBranchComparison,
  verifyBranchComparison,
  verifyDeferredBranchFiles,
} from "../branches/comparison";
import type { BranchTarget } from "../branches/refs";
import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { BranchComparison } from "../contracts/branches";
import type { ReviewChatRequest, ReviewChatResult } from "../contracts/chat";
import { recordHandledException } from "../observability/host-diagnostics";
import type { RepositoryGrant } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { chatKind, type StoredChat } from "./conversation";
import { storeLineThread } from "./line-thread";

type Tips = Pick<
  BranchComparison,
  "branch" | "defaultBranch" | "base" | "head"
>;

export async function branchChatAccess(
  store: CacheScope,
  grant: RepositoryGrant,
  credentials: Credentials,
  branch: string,
  signal: AbortSignal,
  targetBranch?: BranchTarget,
) {
  const { reader, confirmTarget, ...current } = await branchTips(
    grant,
    credentials,
    branch,
    signal,
    targetBranch,
  );
  const checked = new Map<string, BranchComparison>();
  const missing = new Set<string>();
  const compare = (tips: Tips, path?: string) =>
    pinnedBranchComparison(reader, grant.url, tips, path);
  async function authorized(chat: StoredChat, list = false) {
    const source = chat.branchSource;
    if (!source) return false;
    const path = list ? undefined : chat.filePath;
    const key = JSON.stringify([source.revision, path]);
    let comparison = checked.get(key);
    if (!comparison) {
      // Old conversations remain readable only if the original comparison evidence is still accessible.
      comparison = await compare(
        {
          branch,
          defaultBranch: source.defaultBranch,
          base: source.base,
          head: source.head,
        },
        path,
      );
      for (const file of comparison.files.items) delete file.patch;
      checked.set(key, comparison);
    }
    if (comparison.revision !== source.revision) return false;
    const deferred = source.deferred ?? [];
    await verifyDeferredBranchFiles(
      grant,
      credentials,
      comparison,
      chat.filePath ? [chat.filePath] : deferred.map(([path]) => path),
      signal,
    );
    const witnesses = branchWitnesses(comparison);
    if (chat.filePath)
      return source.witness === witnesses.files.get(chat.filePath);
    return (
      source.witness === witnesses.overview &&
      deferred.every(
        ([path, fingerprint]) => witnesses.files.get(path) === fingerprint,
      )
    );
  }
  async function check(chat: StoredChat) {
    if (!(await authorized(chat)))
      throw new RepositoryError(
        "The reviewed branch evidence is no longer available.",
      );
  }
  return {
    check,
    async list(result: ReviewChatResult) {
      const threads = [];
      for (const thread of result.threads ?? []) {
        signal.throwIfAborted();
        const chat = store.get<StoredChat>(
          grant.url,
          chatKind(branch),
          thread.id,
        );
        const source = chat?.branchSource;
        if (!chat || !source || missing.has(source.revision)) continue;
        try {
          if (await authorized(chat, true)) threads.push(thread);
        } catch (error) {
          signal.throwIfAborted();
          // A force-push may leave one historical commit unreachable without affecting current chats.
          if (
            !(error instanceof RepositoryError) ||
            error.status !== 404 ||
            (source.base === current.base && source.head === current.head)
          )
            throw error;
          recordHandledException("restore-review", error);
          missing.add(source.revision);
        }
      }
      return {
        threads,
        ...(threads.some((t) => t.id === result.lastId) && {
          lastId: result.lastId,
        }),
      };
    },
    async lines(op: Extract<ReviewChatRequest, { action: "lines" }>) {
      const data = await compare(current, op.selection.path);
      const file = data.files.items.find((f) => f.path === op.selection.path);
      if (
        !file?.patch ||
        file.partial ||
        !file.fingerprint ||
        file.fingerprint !== op.selection.fingerprint ||
        data.revision !== op.selection.revision
      )
        throw new RepositoryError(
          "The branch diff changed. Refresh the comparison and select the lines again.",
        );
      await verifyBranchComparison(
        grant,
        credentials,
        data,
        signal,
        targetBranch,
      );
      checked.set(JSON.stringify([data.revision, file.path]), data);
      return storeLineThread(
        store,
        grant.url,
        branch,
        signal,
        op,
        {
          ...file,
          patch: file.patch,
          fingerprint: file.fingerprint,
          kind: "patch",
        },
        {
          head: data.head,
          needsContents: true,
          branchSource: branchSource(data, file.fingerprint),
        },
        check,
      );
    },
    async writable(chat: StoredChat) {
      confirmTarget();
      const source = chat.branchSource;
      if (
        !source ||
        current.defaultBranch !== source.defaultBranch ||
        current.base !== source.base ||
        current.head !== source.head
      )
        throw new RepositoryError(
          "This branch conversation is read-only. Open the current comparison to ask a question.",
        );
    },
    async confirm() {
      const fresh = await branchTips(
        grant,
        credentials,
        branch,
        signal,
        targetBranch,
      );
      if (
        fresh.head !== current.head ||
        fresh.base !== current.base ||
        fresh.defaultBranch !== current.defaultBranch
      )
        throw new RepositoryError(
          "The branch changed while Hodges was answering. Refresh the comparison.",
        );
    },
  };
}
