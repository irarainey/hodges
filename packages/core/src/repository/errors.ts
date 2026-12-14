import type { azureChangeDetails } from "../pulls/azure-change-diagnostics";

export class RepositoryError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export class RepositoryAccessError extends RepositoryError {}

export class ReviewSupersededError extends RepositoryError {
  static readonly code = "HODGES-REVIEW-SUPERSEDED";

  constructor(
    message = "The PR changed while it was being reviewed. Refresh and review the new revision.",
  ) {
    super(message);
  }
}

export function isProviderServerStatus(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 500 &&
    value <= 599
  );
}

export type PullDetailField =
  | "record"
  | "list"
  | "text"
  | "pull"
  | "pull.number"
  | "pull.repository"
  | "pull.title"
  | "pull.description"
  | "pull.state"
  | "revision.base"
  | "revision.head"
  | "iterations"
  | "iteration.id"
  | "commits"
  | "commit.id"
  | "commit.message"
  | "changes"
  | "change.item"
  | "change.path"
  | "change.status"
  | "pagination";

export class PullDetailError extends RepositoryError {
  static readonly code = "HODGES-PR-INVALID-DETAILS";
  azureChange?: ReturnType<typeof azureChangeDetails>;
  providerOperation?:
    | "iteration-changes"
    | "commit-comparison"
    | "commit-changes";

  constructor(
    readonly field: PullDetailField = "record",
    readonly expected?: "object" | "list" | "string",
    readonly received?:
      | "missing"
      | "null"
      | "list"
      | "object"
      | "string"
      | "boolean"
      | "number"
      | "other",
  ) {
    super("The provider returned unexpected pull request details.");
  }
}

export class StaleFileDiffError extends RepositoryError {
  constructor(
    message = "The file diff has changed. Refresh the PR details before reviewing it.",
  ) {
    super(message);
  }
}
