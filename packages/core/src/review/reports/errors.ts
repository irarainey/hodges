/** Review failures with a safe, actionable message for either host. */
export class ReviewError extends Error {}

export class ReviewModelsUnavailableError extends ReviewError {
  constructor(models: readonly string[]) {
    super(
      `Currently unavailable on GitHub Copilot: ${models.join(", ")}. Choose another model in Preferences → Models or retry when access returns.`,
    );
  }
}

export class ModelRetryDeferredError extends ReviewError {
  constructor() {
    super(
      "The model provider asked Hodges to wait longer than this request allows. Try again later.",
    );
  }
}

export const reviewFormatDescriptions = {
  review:
    "The model returned JSON that doesn’t match the expected review format.",
  "invalid-json": "The model didn’t return valid JSON.",
  "invalid-fields": "The review object has missing or unexpected fields.",
  "missing-scorecard": "The review is missing its scorecard.",
  "invalid-scorecard": "The review scorecard has invalid scores or reasons.",
  "invalid-summary":
    "The review explanation did not meet the prose or length requirements.",
  "invalid-finding":
    "The review finding or its changed-line reference is invalid.",
  "missing-evidence": "The review does not account for its required evidence.",
} as const;

export class ReviewFormatError extends ReviewError {
  readonly description: string;

  constructor(
    readonly correction: string,
    readonly kind: keyof typeof reviewFormatDescriptions = "review",
    exhausted?: { retries: number; cause: ReviewFormatError },
  ) {
    const description = exhausted
      ? `${reviewFormatDescriptions[kind]} Hodges used all ${exhausted.retries} automatic retries.`
      : reviewFormatDescriptions[kind];
    super(`${description} Try the review again.`, exhausted);
    this.description = description;
  }
}
