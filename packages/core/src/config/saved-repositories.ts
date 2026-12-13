import { parseRepository } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import type { WorkspacePreferences } from "./workspace-preferences";

export type SavedRepositoryChange =
  | { action: "add" | "remove"; url: string }
  | { action: "move"; url: string; target: string };

export function requireSavedRepository(repositories: string[], input: unknown) {
  const url = parseRepository(input).url;
  if (!repositories.includes(url))
    throw new RepositoryError("That repository is no longer in the workspace.");
  return url;
}

export function changeSavedRepository(
  next: WorkspacePreferences,
  change: Record<string, unknown>,
) {
  const url = parseRepository(change.url).url;
  const repositories = next.repositories;
  if (change.action === "move") {
    const target = requireSavedRepository(repositories, change.target);
    requireSavedRepository(repositories, url);
    const reordered = repositories.filter((item) => item !== url);
    reordered.splice(repositories.indexOf(target), 0, url);
    next.repositories = reordered;
  } else if (change.action === "add" && !("target" in change)) {
    if (!repositories.includes(url)) {
      if (repositories.length >= 512)
        throw new RepositoryError("The workspace repository list is full.");
      next.repositories = [url, ...repositories];
      next.selectedRepository = url;
    }
  } else if (change.action === "remove" && !("target" in change)) {
    next.repositories = repositories.filter((item) => item !== url);
    delete next.pullFilters[url];
    next.fileRiskFilters = next.fileRiskFilters.filter(
      (filter) => filter.url !== url,
    );
    delete next.pullSorts[url];
    delete next.selectedBranches[url];
    delete next.repositoryPreferences[url];
  } else throw new RepositoryError("Invalid workspace preferences.");
}
