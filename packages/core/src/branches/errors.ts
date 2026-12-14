import { RepositoryError } from "../repository/errors";

// Fixed descriptions can be included in opt-in diagnostics without exposing branch names.
export const branchErrors = {
  invalidComparison:
    "The repository provider returned an incomplete or unexpected branch comparison.",
  compareLimit:
    "The GitLab branch comparison exceeds the 8 MiB response limit. Compare a smaller range of changes or review the merge request instead.",
  interruptedComparison:
    "Could not finish reading the branch comparison. Check the connection and try again.",
  access:
    "GitHub could not read this branch comparison. Check that the branch still exists and the repository credential has Contents: Read-only access.",
  forbidden:
    "GitHub denied read access to this branch (HTTP 403). Check that the repository token or GitHub App has Contents: Read-only access to this repository, then reconnect if needed.",
  stale:
    "The branch comparison changed. Refresh the comparison before reviewing it.",
  incomplete:
    "No complete text diffs are available for this branch. No rating was assigned.",
  unavailable: "No complete text diff is available for this file.",
  deferred:
    "The branch preview budget omitted this diff. Review the file individually.",
  noRetainedDiffs:
    "No complete text diff fit in this branch comparison. Review a deferred file individually.",
  missingReports:
    "The overview needs current file reviews. Review all branch files first.",
  superseded:
    "Another review changed the saved branch assessments. Refresh the comparison.",
} as const;

export function invalid(cause?: unknown): never {
  throw new RepositoryError(branchErrors.invalidComparison, undefined, {
    cause,
  });
}
