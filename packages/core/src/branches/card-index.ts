import type { CacheScope } from "../cache/sqlite-store";

// Older assessment keys are hashes: they can't identify a branch without its
// comparison. Only repositories with pre-index reviews need a speculative restore.
function legacyReviews(store: CacheScope, repo: string) {
  const known = store.get<boolean>(repo, "branch-card-index", "legacy");
  if (known !== undefined) return known;
  const legacy =
    store.hasKind(repo, "branch-assessment-v2") ||
    store.hasKind(repo, "branch-assessment-v1");
  store.set(repo, "branch-card-index", "legacy", legacy);
  return legacy;
}

export function mayRestoreBranchCard(
  store: CacheScope | undefined,
  repo: string,
  branch: string,
) {
  return (
    !!store &&
    (store.has(repo, "branch-card", branch) || legacyReviews(store, repo))
  );
}

export function rememberBranchCard(
  store: CacheScope | undefined,
  repo: string,
  branch: string,
) {
  if (!store) return;
  legacyReviews(store, repo);
  store.set(repo, "branch-card", branch, true);
}
