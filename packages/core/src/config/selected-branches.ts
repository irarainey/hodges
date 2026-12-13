import { branchName } from "../branches/name";
import { parseRepository } from "../repository/address";
import { RepositoryError } from "../repository/errors";
import { requireSavedRepository } from "./saved-repositories";

export type SelectedBranchChange = {
  url: string;
  name: string;
  action: "add" | "remove";
};

function savedGitHub(repositories: string[], input: unknown) {
  const url = requireSavedRepository(repositories, input);
  if (parseRepository(url).provider !== "github")
    throw new RepositoryError(
      "Branch reviews are available for GitHub repositories.",
    );
  return url;
}

function checkSize(selected: Record<string, string[]>) {
  const lists = Object.values(selected);
  if (
    lists.some((names) => names.length > 32) ||
    lists.reduce((sum, names) => sum + names.length, 0) > 256
  )
    throw new RepositoryError(
      "Select up to 32 branches per repository and 256 in the workspace.",
    );
  return selected;
}

export function readSelectedBranches(input: unknown, repositories: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new RepositoryError("Invalid saved branch selection.");
  const selected: Record<string, string[]> = {};
  for (const [key, names] of Object.entries(input)) {
    const url = savedGitHub(repositories, key);
    if (!Array.isArray(names) || names.length > 32)
      throw new RepositoryError("Invalid saved branch selection.");
    if (names.length) selected[url] = [...new Set(names.map(branchName))];
  }
  return checkSize(selected);
}

export function updateSelectedBranches(
  current: Record<string, string[]>,
  input: unknown,
  repositories: string[],
) {
  if (
    !input ||
    typeof input !== "object" ||
    !("url" in input) ||
    !("name" in input) ||
    !("action" in input) ||
    Object.keys(input).length !== 3 ||
    (input.action !== "add" && input.action !== "remove")
  )
    throw new RepositoryError("Invalid branch selection.");
  const url = savedGitHub(repositories, input.url);
  const name = branchName(input.name);
  const names = new Set(current[url]);
  if (input.action === "add") names.add(name);
  else names.delete(name);
  const next = { ...current };
  if (names.size) next[url] = [...names];
  else delete next[url];
  return checkSize(next);
}
