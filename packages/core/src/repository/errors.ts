export class RepositoryError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export class RepositoryAccessError extends RepositoryError {}

export class StaleFileDiffError extends RepositoryError {
  constructor(
    message = "The file diff has changed. Refresh the PR details before reviewing it.",
  ) {
    super(message);
  }
}
