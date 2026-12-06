import type { CacheScope } from "../cache/sqlite-store";
import { recordHandledException } from "../observability/host-diagnostics";
import { confirmCommitRead } from "../repository/commit-access";
import { RepositoryError } from "../repository/errors";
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
  unread?: string[];
};

// Optional display metadata must not turn a large PR into a history crawl.
const maxOriginReads = 12;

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
          return lastCommit ? { ...file, lastCommit } : file;
        }),
      },
    };
  }
  if (!commits.truncated && commits.items.length === 1 && members.has(head)) {
    for (const { path } of files.items) origins.set(path, head);
    return display();
  }
  if (!members.size) return details;
  const kind = "file-commits-v1",
    key = String(number);
  const hit = cache?.get<Saved>(repository, kind, key);
  try {
    const resume = hit?.revision === revision && hit.root === ctx.root.href;
    let pending = new Set(files.items.map((f) => f.path));
    if (resume) {
      // PR visibility alone does not certify access to repository history.
      if (hit.origins.length && !(await canRestore(ctx, head))) return details;
      signal.throwIfAborted();
      for (const [path, id] of hit.origins) {
        if (members.has(id) || id === head) {
          origins.set(path, id);
          pending.delete(path);
        }
      }
      if (hit.unread)
        pending = new Set(hit.unread.filter((path) => pending.has(path)));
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
      });
      signal.throwIfAborted();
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
    const paths = [...pending].slice(0, remaining);
    for (let i = 0; i < paths.length; i += 3) {
      signal.throwIfAborted();
      const batch = paths.slice(i, i + 3);
      const ids: (string | null)[] = await Promise.all(
        batch.map((path) => {
          const load = () => lastPathCommit(ctx, head, path);
          return ctx.immutable?.read(head, `last-path:${path}`, load) ?? load();
        }),
      );
      for (const [j, id] of ids.entries()) {
        if (id && (members.has(id) || id === head)) origins.set(batch[j], id);
        pending.delete(batch[j]);
      }
    }
    signal.throwIfAborted();
    if (cache && !commits.truncated && !files.truncated)
      cache.set(repository, kind, key, {
        root: ctx.root.href,
        revision,
        origins: [...origins],
        unread: [...pending],
      } satisfies Saved);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    recordHandledException("pull-metadata", error);
  }
  return display();
}
