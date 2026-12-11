/** Review failures with a safe, actionable message for either host. */
export class ReviewError extends Error {}

export class ModelRetryDeferredError extends ReviewError {
  constructor() {
    super(
      "The model provider asked Hodges to wait longer than this request allows. Try again later.",
    );
  }
}

export class ReviewFormatError extends ReviewError {
  constructor(readonly correction: string) {
    super(
      "The model returned a review Hodges couldn’t read. Try the review again.",
    );
  }
}
