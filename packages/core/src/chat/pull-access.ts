import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import { snapshotChange } from "../diff/snapshot-change";
import { fileLookup } from "../pulls/changed-files";
import { pullContext } from "../pulls/context";
import { fileSource } from "../pulls/revision";
import type { RepositoryGrant } from "../repository/address";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryError } from "../repository/errors";
import type { StoredChat } from "./conversation";
import { confirmGithubLineAccess } from "./line-thread";

export async function pullChatAccess(
  store: CacheScope,
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
  listing: boolean,
) {
  const ctx = await pullContext(grant, credentials, number, signal);
  const checkedCurrentCommit = ctx.gitlab && listing;
  if (checkedCurrentCommit) await confirmCommitRead(ctx, ctx.root, ctx.pr.sha);
  signal.throwIfAborted();
  return {
    async check(chat: StoredChat) {
      if (ctx.github && chat.lineRevision)
        return confirmGithubLineAccess(ctx, chat);
      if (!ctx.github || chat.needsContents) {
        const current = ctx.pr[ctx.github ? "head" : "lastMergeSourceCommit"];
        const currentHead = ctx.gitlab
          ? ctx.pr.sha
          : current && typeof current === "object"
            ? Reflect.get(current, ctx.github ? "sha" : "commitId")
            : undefined;
        const witness = chat.head ?? currentHead;
        if (!checkedCurrentCommit || witness !== ctx.pr.sha)
          await confirmCommitRead(ctx, ctx.root, witness);
      }
    },
    async writable(chat: StoredChat) {
      if (
        chat.lineRevision &&
        (await fileSource(ctx)).revision !== chat.lineRevision
      )
        throw new RepositoryError(
          "The PR changed. Select lines from the current diff to ask a new question.",
        );
    },
    async hydrate(chat: StoredChat) {
      if (!chat.legacyFile || chat.turns.length) return;
      const lookup = await fileLookup(
        grant,
        credentials,
        number,
        chat.legacyFile.path,
        signal,
        true,
        store,
      );
      if (
        lookup.revision &&
        lookup.revision === chat.legacyFile.revision &&
        lookup.stamp
      ) {
        const entry = await lookup.locate();
        const { completePatch: _full, ...change } = await snapshotChange(
          { ctx: lookup.ctx, entry, revision: lookup.revision },
          signal,
          chat.needsContents,
        );
        if (
          change.kind === "patch" &&
          change.fingerprint === chat.legacyFile.fingerprint
        ) {
          await lookup.verify();
          const { extra: _extra, ...excerpt } = change;
          chat.evidence = { ...chat.evidence, verifiedChange: excerpt };
        }
      }
    },
  };
}
