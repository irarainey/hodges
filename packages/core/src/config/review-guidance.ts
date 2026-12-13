import type { ReviewGuidance } from "../contracts/review-options";
import type { WorkspacePreferences } from "./workspace-preferences";

export function guidanceForRepository(
  preferences: WorkspacePreferences | null | undefined,
  url: string,
): ReviewGuidance | undefined {
  const general = preferences?.reviewGuidance || undefined;
  const repository = preferences?.repositoryPreferences[url]?.reviewGuidance;
  return general || repository ? { general, repository } : undefined;
}
