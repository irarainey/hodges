import type { CacheScope } from "../cache/sqlite-store";
import {
  type CommitFileList,
  isCommitComparison,
} from "../contracts/commit-files";
import { recordHandledException } from "../observability/host-diagnostics";
import { RepositoryError } from "../repository/errors";
import { isGitObjectId } from "../repository/object-id";
import type { PullDetails } from "./context";

type Count = { id: string; count: number; complete?: boolean };

export function commitFileCounts(
  scope: CacheScope,
  repository: string,
  number: number,
  root: URL,
) {
  const kind = JSON.stringify(["commit-file-count-v2", root.href]);
  const lists = JSON.stringify(["commit-paths-v1", root.href]);
  function saveFiles(id: string, files: CommitFileList) {
    return scope.transaction(() => {
      if (files.mayBeIncomplete) {
        const previous = scope.get<CommitFileList>(repository, lists, id);
        if (previous && !previous.mayBeIncomplete) return previous.paths.length;
      }
      scope.set(repository, lists, id, files);
      const count = files.paths.length;
      scope.set(repository, kind, id, {
        id,
        count,
        complete: !files.mayBeIncomplete,
      } satisfies Count);
      return count;
    });
  }
  async function restore(
    details: PullDetails,
    canReadHistory: (witness: string) => Promise<boolean>,
    signal: AbortSignal,
  ): Promise<Record<string, number> | undefined> {
    const head = details.headCommit;
    const members = new Set(details.commits.items.map(({ id }) => id));
    if (head) members.add(head);
    const saved = scope.values<Count>(repository, kind, [...members]);
    // Older builds saved only a PR-local count. Keep it until the list is read.
    const legacy = JSON.stringify(["commit-file-count", number, root.href]);
    const known = new Set(saved.map((row) => row.id));
    for (const row of scope.values<Count>(repository, legacy))
      if (members.has(row.id) && !known.has(row.id)) saved.push(row);
    const counts = new Map(Object.entries(details.commitFileCounts ?? {}));
    if (head && isCommitComparison(details, head)) {
      const count = details.files.items.length;
      counts.set(head, count);
      if (
        !saved.some(
          (row) => row.id === head && row.count === count && row.complete,
        ) ||
        !scope.has(repository, lists, head)
      )
        saveFiles(head, {
          paths: details.files.items.map((file) => file.path),
          mayBeIncomplete: false,
        });
    }
    if (saved.length) {
      const hits = saved.filter(({ id }) => !counts.has(id));
      if (hits.length) {
        try {
          // A PR listing alone does not grant access to commit diff metadata.
          if (await canReadHistory(isGitObjectId(head) ? head : hits[0].id))
            for (const { id, count } of hits) counts.set(id, count);
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof RepositoryError)) throw error;
          recordHandledException("pull-metadata", error);
        }
      }
    }
    signal.throwIfAborted();
    return counts.size ? Object.fromEntries(counts) : undefined;
  }
  return {
    files: (id: string) => scope.get<CommitFileList>(repository, lists, id),
    saveFiles,
    restore,
  };
}
