import type { CacheScope } from "../cache/sqlite-store";
import { recordHandledException } from "../observability/host-diagnostics";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryAccessError, RepositoryError } from "../repository/errors";
import { isComparisonRevision, isGitObjectId } from "../repository/object-id";
import { commitFileCounts } from "./commit-file-counts";
import { changedCommitPaths } from "./commit-paths";
import {
  invalid,
  list,
  object,
  type PullContext,
  type PullDetails,
} from "./context";

async function lastPathCommit(
  ctx: PullContext,
  head: string,
  path: string,
): Promise<string | null> {
  const url = new URL(ctx.gitlab ? "repository/commits" : "commits", ctx.root);
  if (ctx.github || ctx.gitlab) {
    url.searchParams.set(ctx.github ? "sha" : "ref_name", head);
    url.searchParams.set("path", path);
    url.searchParams.set("per_page", "1");
    if (ctx.gitlab) url.searchParams.set("order", "topo");
  } else {
    url.search = new URLSearchParams({
      "api-version": "7.1",
      "itemVersion.versionType": "commit",
      "itemVersion.version": head,
      itemPath: path,
      excludeDeletes: "false",
      $top: "1",
    }).toString();
  }
  const { data } = await ctx.get(url);
  const [first] = list(
    ctx.github || ctx.gitlab ? data : object(data).value,
    "commits",
  );
  if (first === undefined) return null;
  const id = object(first)[ctx.github ? "sha" : ctx.gitlab ? "id" : "commitId"];
  return isGitObjectId(id) ? id : invalid("commit.id");
}

type Saved = {
  root: string;
  revision: string;
  origins: [string, string][];
  noHistory?: string[];
  nextPath?: string;
};

function stopsHistory(error: RepositoryError) {
  return (
    error instanceof RepositoryAccessError ||
    [401, 403, 429].includes(error.status ?? 0)
  );
}

function sameSource(a: Saved | undefined, b: Saved | undefined) {
  return a?.revision === b?.revision && a?.root === b?.root;
}

function saveProgress(
  cache: CacheScope,
  repository: string,
  key: string,
  initial: Saved | undefined,
  next: Saved,
) {
  cache.transaction(() => {
    const latest = cache.get<Saved>(repository, kind, key);
    if (latest && sameSource(latest, next)) {
      const origins = new Map([...next.origins, ...latest.origins]);
      next.origins = [...origins];
      next.noHistory = [
        ...new Set([...(next.noHistory ?? []), ...(latest.noHistory ?? [])]),
      ].filter((path) => !origins.has(path));
      if (latest.nextPath !== initial?.nextPath)
        next.nextPath = latest.nextPath;
    } else if (!sameSource(latest, initial)) {
      // Another open replaced or cleared this PR's comparison while we read.
      return;
    }
    cache.set(repository, kind, key, next);
  });
}

// Optional display metadata must not turn a large PR into a history crawl.
const maxOriginReads = 12;
const kind = "file-commits-v1";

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
  const key = String(number);
  const hit = cache?.get<Saved>(repository, kind, key);
  try {
    const resume = hit?.revision === revision && hit.root === ctx.root.href;
    const pending = new Set(files.items.map((f) => f.path));
    const noHistory = new Set<string>();
    if (resume) {
      // PR visibility alone does not certify access to repository history.
      if (hit.origins.length && !(await canRestore(ctx, head))) return details;
      signal.throwIfAborted();
      for (const [path, id] of hit.origins)
        if (pending.delete(path)) origins.set(path, id);
      for (const path of hit.noHistory ?? [])
        if (pending.delete(path)) noHistory.add(path);
      if (!pending.size) return display();
    }
    const visited = new Set<string>();
    let remaining = maxOriginReads;
    const takeRead = () => {
      signal.throwIfAborted();
      if (!remaining) return false;
      remaining--;
      return true;
    };
    let current = resume ? undefined : members.get(head);
    while (current && !commits.truncated && !visited.has(current.id)) {
      signal.throwIfAborted();
      if (visited.size + 1 === commits.items.length) {
        for (const path of pending) origins.set(path, current.id);
        pending.clear();
        break;
      }
      // Walk a proven linear suffix, never infer ancestry from timestamps.
      // One commit listing can identify hundreds of files in the same read.
      const parent = current.soleParent && members.get(current.soleParent);
      if (
        !parent ||
        pending.size <= commits.items.length - visited.size - 1 ||
        !remaining
      )
        break;
      const changes = await changedCommitPaths(ctx, current.id, {
        wanted: pending,
        takeRead,
      }).catch((error: unknown) => {
        signal.throwIfAborted();
        if (!(error instanceof RepositoryError) || stopsHistory(error))
          throw error;
        recordHandledException("pull-metadata", error);
      });
      signal.throwIfAborted();
      if (!changes) break;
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
    const unresolved = [...pending];
    const start =
      resume && hit.nextPath ? unresolved.indexOf(hit.nextPath) : -1;
    // Rotate only unresolved paths so repeated failures can't exhaust every
    // open's budget before later files get their first lookup.
    const ordered =
      start > 0
        ? unresolved.slice(start).concat(unresolved.slice(0, start))
        : unresolved;
    const paths = ordered.slice(0, remaining);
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
            if (stopsHistory(error)) stopped = true;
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
    if (cache)
      saveProgress(cache, repository, key, hit, {
        root: ctx.root.href,
        revision,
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
