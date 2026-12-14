import { reviewPatchChars } from "../../diff/preview";
import { trackWork } from "../../observability/activity-log";
import { withSourceReadPhase } from "../../observability/source-read-metrics";
import { readCommitSnapshot } from "../../pulls/snapshots/commit";
import { readPullSnapshot } from "../../pulls/snapshots/pull";
import { type ReviewJob, warmReviewRuntime } from "../job";
import { excludedFileCategory } from "../reports/risk";

export async function readReviewSnapshot(job: ReviewJob) {
  const { grant, credentials, number, sha, signal, cache, execution } = job;
  const prepared = !sha
    ? execution.prepared?.take(grant.url, number, execution.snapshot)
    : undefined;
  const [read] = await Promise.all([
    trackWork(execution.activity, "readReviewSnapshot", signal, async () =>
      withSourceReadPhase("snapshot", () =>
        sha
          ? readCommitSnapshot(
              grant,
              credentials,
              number,
              sha,
              signal,
              cache?.sourceStore,
            )
          : readPullSnapshot(
              grant,
              credentials,
              number,
              signal,
              reviewPatchChars,
              prepared,
              undefined,
              cache?.sourceStore,
            ),
      ),
    ),
    job.models.length <= 1 &&
    !job.resume &&
    !execution.overviewOnly &&
    prepared?.entries.some(({ file }) => !excludedFileCategory(file.path))
      ? warmReviewRuntime(job)
      : undefined,
  ]);
  return read;
}
