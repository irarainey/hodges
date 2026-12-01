import { reviewConcurrency } from "@workspace/core/contracts";
import type { Sessions } from "../sessions/sessions";

type Session = NonNullable<ReturnType<Sessions["get"]>>;

export function createReviewJobs() {
  let outstandingReviews = 0;
  const reviewBusy = (session: Session) =>
    session.testingConnection ||
    session.activeReviews >= reviewConcurrency ||
    outstandingReviews >= 2 * reviewConcurrency;
  async function reviewJob<T>(session: Session, run: () => Promise<T>) {
    session.activeReviews++;
    outstandingReviews++;
    try {
      return await run();
    } finally {
      session.activeReviews--;
      outstandingReviews--;
    }
  }
  return { reviewBusy, reviewJob };
}

export type ReviewJobs = ReturnType<typeof createReviewJobs>;
