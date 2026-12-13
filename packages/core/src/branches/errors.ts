import { RepositoryError } from "../repository/errors";

// Fixed descriptions can be included in opt-in diagnostics without exposing branch names.
export const branchErrors = {
  invalidComparison:
    "The repository provider returned an incomplete or unexpected branch comparison.",
  access:
    "GitHub could not read this branch comparison. Check that the branch still exists and the repository credential has Contents: Read-only access.",
  stale:
    "The branch comparison changed. Refresh the comparison before reviewing it.",
  incomplete:
    "No complete text diffs are available for this branch. No rating was assigned.",
  unavailable: "No complete text diff is available for this file.",
  missingReports:
    "The overview needs current file reviews. Review all branch files first.",
  superseded:
    "Another review changed the saved branch assessments. Refresh the comparison.",
} as const;

export function invalid(): never {
  throw new RepositoryError(branchErrors.invalidComparison);
}
