import { changedCommitPaths } from "./commit-paths";
import type { CommitSummary, PullContext } from "./context";

// Beyond a merge, timestamps and PR list order cannot establish the last touch.
// Compare all remaining member listings before trusting a unique path match.
export async function azureFileOrigins(
  ctx: PullContext,
  commits: CommitSummary[],
  wanted: ReadonlySet<string>,
  takeRead: () => boolean,
  singleParent: (commit: CommitSummary) => Promise<string | undefined>,
  pathBudget: number,
) {
  const touches = new Map<string, string[]>();
  for (const { id } of commits) {
    const changes = await changedCommitPaths(ctx, id, { wanted, takeRead });
    if (!changes.complete && changes.paths.size !== wanted.size) return;
    for (const path of changes.paths) {
      const ids = touches.get(path);
      if (ids) ids.push(id);
      else touches.set(path, [id]);
    }
  }
  const found = new Map<string, string>();
  const repeated = [];
  for (const [path, ids] of touches) {
    if (ids.length === 1) found.set(path, ids[0]);
    else repeated.push({ path, ids });
  }
  if (repeated.length <= pathBudget) return found;

  // Two touches on the same side of a merge can still be ordered by ancestry.
  // Stop at a merge or an unknown parent; leave competing branches to path history.
  const members = new Map(commits.map((c) => [c.id, c]));
  const ancestry = new Map<string, Set<string>>();
  for (const { path, ids } of repeated) {
    for (const id of ids) {
      let older = ancestry.get(id);
      if (!older) {
        older = new Set<string>();
        ancestry.set(id, older);
        let current = members.get(id);
        while (current) {
          const parent = await singleParent(current);
          if (!parent || parent === id || older.has(parent)) break;
          older.add(parent);
          current = members.get(parent);
        }
      }
      if (ids.every((other) => other === id || older.has(other))) {
        found.set(path, id);
        break;
      }
    }
  }
  return found;
}
