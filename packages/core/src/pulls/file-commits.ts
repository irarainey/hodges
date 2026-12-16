import type { CacheScope } from "../cache/sqlite-store";
import { recordHandledException } from "../observability/host-diagnostics";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryAccessError, RepositoryError } from "../repository/errors";
import { isComparisonRevision, isGitObjectId } from "../repository/object-id";
import { azureFileOrigins } from "./azure-file-history";
import { commitFileCounts } from "./commit-file-counts";
import { azureCommitMetadata } from "./commit-pages";
import { changedCommitPaths, lastPathCommit } from "./commit-paths";
import type { CommitSummary, PullContext, PullDetails } from "./context";
import { fileCommitCache } from "./file-commit-cache";

function stopsHistory(error: RepositoryError) {
  return (
    error instanceof RepositoryAccessError ||
    [401, 403, 429].includes(error.status ?? 0)
  );
}

// Optional display metadata must not turn a large PR into a history crawl.
const maxOriginReads = 12;
const maxBulkReads = 24;

export type HistoryAccess = (
  ctx: PullContext,
  head: string,
) => Promise<boolean>;

export const confirmHistoryAccess: HistoryAccess = async (ctx, head) => {
  await (ctx.immutable?.check(head) ?? confirmCommitRead(ctx, ctx.root, head));
  return true;
};

export async function withFileCommits(
  ctx: PullContext,
  details: PullDetails,
  repository: string,
  number: number,
  signal: AbortSignal,
  cache?: CacheScope,
  canRestore: HistoryAccess = confirmHistoryAccess,
): Promise<PullDetails> {
  const { headCommit: head, revision, commits, files } = details;
  if (
    !isGitObjectId(head) ||
    !isComparisonRevision(revision) ||
    !files.items.length
  )
    return details;
  const members = new Map(
    commits.items.filter((c) => isGitObjectId(c.id)).map((c) => [c.id, c]),
  );
  const origins = new Map<string, string>();
  const counts = new Map<string, number>();
  function display(): PullDetails {
    return {
      ...details,
      ...(counts.size && { commitFileCounts: Object.fromEntries(counts) }),
      files: {
        ...files,
        items: files.items.map((file) => {
          const lastCommit = origins.get(file.path);
          return lastCommit && (lastCommit === head || members.has(lastCommit))
            ? { ...file, lastCommit }
            : file;
        }),
      },
    };
  }
  if (!commits.truncated && commits.items.length === 1 && members.has(head)) {
    for (const { path } of files.items) origins.set(path, head);
    return display();
  }
  if (!members.size && !commits.truncated) return details;
  const azure = !ctx.github && !ctx.gitlab;
  const saved = fileCommitCache(
    cache,
    repository,
    number,
    azure,
    ctx.root.href,
    revision,
  );
  const { hit, legacy } = saved;
  const bulk =
    azure &&
    !hit?.checkedAllPaths &&
    !commits.truncated &&
    members.size === commits.items.length &&
    members.has(head) &&
    members.size <= maxBulkReads &&
    (files.items.length > maxOriginReads ||
      files.items.some((file) => /delete/i.test(file.status)));
  try {
    const pending = new Set(files.items.map((f) => f.path));
    const noHistory = new Set<string>();
    if (hit || legacy) {
      // PR visibility alone does not certify access to repository history.
      if (
        (hit?.origins.length || legacy?.origins.length) &&
        !(await canRestore(ctx, head))
      )
        return details;
      signal.throwIfAborted();
      for (const [path, id] of [
        ...(hit?.origins ?? []),
        ...(legacy?.origins ?? []),
      ])
        if (pending.delete(path)) origins.set(path, id);
      for (const path of bulk ? [] : (hit?.noHistory ?? []))
        if (pending.delete(path)) noHistory.add(path);
      if (!pending.size) return display();
    }
    const visited = new Set<string>();
    // Azure can need both parents and changed paths for each commit.
    // Give those shared reads their own allowance; never scale per-file reads.
    let remaining =
      maxOriginReads + (bulk ? Math.min(2 * members.size, maxBulkReads) : 0);
    const takeRead = () => {
      signal.throwIfAborted();
      if (!remaining) return false;
      remaining--;
      return true;
    };
    const parents = new Map<string, string | undefined>();
    let listingFailed = false;
    const recoverListing = (error: unknown) => {
      signal.throwIfAborted();
      if (!(error instanceof RepositoryError) || stopsHistory(error))
        throw error;
      recordHandledException("pull-metadata", error);
      listingFailed = true;
      return undefined;
    };
    async function singleParent(commit: CommitSummary, reserve: number) {
      if (commit.soleParent || !azure) return commit.soleParent;
      if (parents.has(commit.id)) return parents.get(commit.id);
      if (remaining <= reserve || !takeRead()) return;
      const meta = await azureCommitMetadata(ctx, commit.id);
      const id = meta.parents.length === 1 ? meta.parents[0] : undefined;
      parents.set(commit.id, id);
      return id;
    }
    const sharedReadsLeft = () => bulk && remaining > maxOriginReads;
    const readStep = async (commit: CommitSummary) => {
      const id =
        commit.soleParent ||
        (sharedReadsLeft() || pending.size > Math.min(remaining, maxOriginReads)
          ? await singleParent(commit, 1)
          : undefined);
      const parent = id && members.get(id);
      if (!parent) return;
      const changes = await changedCommitPaths(ctx, commit.id, {
        wanted: pending,
        takeRead,
      });
      return { parent, changes };
    };
    let current = !hit || bulk ? members.get(head) : undefined;
    while (current && !commits.truncated && !visited.has(current.id)) {
      signal.throwIfAborted();
      if (visited.size + 1 === commits.items.length) {
        for (const path of pending) origins.set(path, current.id);
        pending.clear();
        break;
      }
      // Keep walking the proven linear history even for the last few Azure
      // files: a deleted path can return 404 at the head.
      if (
        !remaining ||
        (!sharedReadsLeft() &&
          pending.size <= commits.items.length - visited.size - 1)
      )
        break;
      const step = await readStep(current).catch(recoverListing);
      signal.throwIfAborted();
      if (!step) break;
      const { changes, parent } = step;
      if (changes.listedPaths) {
        const count = cache
          ? commitFileCounts(cache, repository, number, ctx.root).saveFiles(
              current.id,
              {
                paths: [...changes.listedPaths],
                mayBeIncomplete: !changes.complete,
              },
            )
          : changes.listedPaths.size;
        counts.set(current.id, count);
      }
      for (const path of changes.paths)
        if (pending.delete(path)) origins.set(path, current.id);
      if (!changes.complete || !pending.size) break;
      visited.add(current.id);
      current = parent;
    }
    const unvisited = [...members.values()].filter((c) => !visited.has(c.id));
    if (
      bulk &&
      !listingFailed &&
      pending.size &&
      unvisited.length <= remaining
    ) {
      const found = await azureFileOrigins(
        ctx,
        unvisited,
        pending,
        takeRead,
        (c) => singleParent(c, maxOriginReads).catch(recoverListing),
      ).catch(recoverListing);
      if (found)
        for (const [path, id] of found)
          if (pending.delete(path)) origins.set(path, id);
    }
    const unresolved = [...pending];
    const start = hit?.nextPath ? unresolved.indexOf(hit.nextPath) : -1;
    // Rotate only unresolved paths so repeated failures can't exhaust every
    // open's budget before later files get their first lookup.
    const ordered =
      start > 0
        ? unresolved.slice(start).concat(unresolved.slice(0, start))
        : unresolved;
    const paths = ordered.slice(0, Math.min(remaining, maxOriginReads));
    let nextPath = ordered[paths.length];
    for (let i = 0; i < paths.length; i += 3) {
      signal.throwIfAborted();
      const batch = paths.slice(i, i + 3);
      let stopped = false;
      const ids = await Promise.all(
        batch.map(async (path) => {
          try {
            const load = () => lastPathCommit(ctx, head, path);
            return await (ctx.immutable?.read(
              head,
              `last-path:${path}`,
              load,
            ) ?? load());
          } catch (error) {
            signal.throwIfAborted();
            if (!(error instanceof RepositoryError)) throw error;
            recordHandledException("pull-metadata", error);
            // Azure can return 404 for a deleted path while the other paths
            // and the repository itself are still readable.
            if (stopsHistory(error) && !(azure && error.status === 404))
              stopped = true;
            // A failed lookup isn't evidence of an empty history. Retry on open.
            return undefined;
          }
        }),
      );
      for (const [j, id] of ids.entries()) {
        if (id === undefined) continue;
        // The last touch is immutable. Whether it is a visible PR member can
        // change as a truncated listing fills in; check membership on display.
        if (id) origins.set(batch[j], id);
        else noHistory.add(batch[j]);
        pending.delete(batch[j]);
      }
      if (stopped) {
        nextPath =
          batch.find((path) => pending.has(path)) ?? ordered[i + batch.length];
        break;
      }
    }
    signal.throwIfAborted();
    saved.save({
      checkedAllPaths:
        hit?.checkedAllPaths || (bulk && !listingFailed) || undefined,
      origins: [...origins],
      noHistory: [...noHistory],
      nextPath,
    });
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    recordHandledException("pull-metadata", error);
  }
  return display();
}
