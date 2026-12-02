/** Review failures with a safe, actionable message for either host. */
export class ReviewError extends Error {}

export class ReviewFormatError extends ReviewError {
  constructor(readonly correction: string) {
    super(
      "The model returned a review Hodges couldn’t read. Try the review again.",
    );
  }
}
