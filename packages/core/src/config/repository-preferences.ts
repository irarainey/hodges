import { branchName } from "../branches/name";
import { RepositoryError } from "../repository/errors";
import { requireSavedRepository } from "./saved-repositories";

export const maxRepositoryReviewGuidanceChars = 1000;

export interface RepositoryPreferences {
  defaultBranch?: string;
  reviewGuidance?: string;
}

export type RepositoryPreferenceChange = RepositoryPreferences & {
  url: string;
};
type Settings = Record<string, RepositoryPreferences>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function fields(input: unknown): RepositoryPreferences {
  if (
    !isRecord(input) ||
    Object.keys(input).some(
      (key) => key !== "reviewGuidance" && key !== "defaultBranch",
    )
  )
    throw new RepositoryError("Invalid repository preferences.");
  const result: RepositoryPreferences = {};
  if ("defaultBranch" in input)
    result.defaultBranch = branchName(input.defaultBranch);
  if ("reviewGuidance" in input) {
    if (
      typeof input.reviewGuidance !== "string" ||
      input.reviewGuidance.length > maxRepositoryReviewGuidanceChars
    )
      throw new RepositoryError(
        `Repository review guidance must be text of at most ${maxRepositoryReviewGuidanceChars} characters.`,
      );
    result.reviewGuidance = input.reviewGuidance.trim();
  }
  return result;
}

function merge(settings: Settings, url: string, patch: RepositoryPreferences) {
  const value = { ...settings[url], ...patch };
  if (!value.reviewGuidance) delete value.reviewGuidance;
  if (Object.keys(value).length) settings[url] = value;
  else delete settings[url];
}

export function readRepositoryPreferences(
  input: unknown,
  repositories: string[],
): Settings {
  if (!isRecord(input))
    throw new RepositoryError("Invalid repository preferences.");
  const result: Settings = {};
  for (const [url, value] of Object.entries(input))
    merge(result, requireSavedRepository(repositories, url), fields(value));
  return result;
}

export function updateRepositoryPreferences(
  settings: Settings,
  input: unknown,
  repositories: string[],
) {
  const changes = Array.isArray(input) ? input : [input];
  if (!changes.length || changes.length > repositories.length)
    throw new RepositoryError(
      "Select a saved repository to update its preferences.",
    );
  for (const change of changes) {
    if (!isRecord(change))
      throw new RepositoryError("Invalid repository preferences.");
    const { url, ...patch } = change;
    if (!Object.keys(patch).length)
      throw new RepositoryError("No repository preferences to update.");
    merge(settings, requireSavedRepository(repositories, url), fields(patch));
  }
}
