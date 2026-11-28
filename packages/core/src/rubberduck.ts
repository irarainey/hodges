import { setTimeout as delay } from "node:timers/promises";
import type { PanelCoverage } from "./contracts";
import { GitHubLoginError } from "./github-login";
import { ReviewError } from "./pull-report";
import { maxRubberduckRetries, RepositoryError } from "./repositories";
import { recordReviewMetric } from "./review-metrics";
import type { SessionReviewSlots } from "./review-scheduler";

type Attempt<T> = { ok: true; value: T } | { ok: false; error: unknown };

export function isReviewInterruption(error: unknown) {
  return (
    error instanceof RepositoryError ||
    error instanceof GitHubLoginError ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function failureKind(error: unknown) {
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      /^Timeout after \d+ms\b/i.test(error.message))
  )
    return "timeout";
  // The SDK exposes provider failures as RPC errors with session.error data.
  const data =
    error && typeof error === "object" && "data" in error ? error.data : error;
  if (!data || typeof data !== "object") return "transient";
  if (
    "errorType" in data &&
    [
      "authentication",
      "authorization",
      "policy",
      "quota",
      "context_limit",
    ].some((kind) => kind === data.errorType)
  )
    return "permanent";
  const status =
    "statusCode" in data
      ? data.statusCode
      : "status" in data
        ? data.status
        : undefined;
  if (
    status === 408 ||
    status === 504 ||
    ("code" in data && data.code === "ETIMEDOUT")
  )
    return "timeout";
  return typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    ![425, 429].includes(status)
    ? "permanent"
    : "transient";
}

/** Run independent reviews, then ask the lead to reconcile the validated drafts. */
export async function reviewWithModels<T>(
  models: readonly string[],
  slots: SessionReviewSlots,
  signal: AbortSignal,
  assess: (
    model: string | undefined,
    ...drafts: [] | [readonly T[]]
  ) => Promise<T>,
  onStart?: () => Promise<void>,
): Promise<{ value: T; panelCoverage?: PanelCoverage }> {
  let started: Promise<void> | undefined;
  const start = async () => {
    if (onStart) {
      started ??= onStart();
      await started;
    }
    signal.throwIfAborted();
  };
  if (models.length <= 1)
    return slots.run(signal, async () => {
      await start();
      return { value: await assess(models[0]) };
    });

  async function stage(ids: readonly string[], ...drafts: [] | [readonly T[]]) {
    let pending = ids.map((_, i) => i);
    const results: Attempt<T>[] = [];
    for (let round = 0; ; round++) {
      const attempts = await Promise.allSettled(
        pending.map((i) =>
          slots.run(signal, async (): Promise<Attempt<T>> => {
            await start();
            try {
              return { ok: true, value: await assess(ids[i], ...drafts) };
            } catch (error) {
              signal.throwIfAborted();
              if (isReviewInterruption(error)) throw error;
              return { ok: false, error };
            }
          }),
        ),
      );
      signal.throwIfAborted();
      attempts.forEach((attempt, j) => {
        if (attempt.status === "rejected") throw attempt.reason;
        results[pending[j]] = attempt.value;
      });
      const hasDraft = drafts.length > 0 || results.some((r) => r.ok);
      pending = pending.filter((i) => {
        const r = results[i];
        if (r.ok) return false;
        const kind = failureKind(r.error);
        return kind === "transient" || (kind === "timeout" && !hasDraft);
      });
      if (!pending.length || round === maxRubberduckRetries) return results;
      recordReviewMetric("rubberduckRetries", pending.length);
      await delay(250 * 2 ** round, undefined, { signal });
    }
  }
  const completed = await stage(models);
  const reviewers = completed.flatMap((result, i) =>
    result.ok ? [{ model: models[i], draft: result.value }] : [],
  );
  const [lead] = reviewers;
  if (!lead) {
    const first = completed[0];
    if (!first.ok && first.error instanceof ReviewError) throw first.error;
    throw new ReviewError(
      "None of the selected models returned a usable review. Retry or check the models in Preferences.",
    );
  }
  if (reviewers.length < models.length)
    recordReviewMetric("rubberduckPartialPanels");
  let reason: PanelCoverage["reason"] = completed.some(
    (r) => !r.ok && failureKind(r.error) === "timeout",
  )
    ? "timeout"
    : "unavailable";
  if (reviewers.length > 1) {
    const [final] = await stage(
      [lead.model],
      reviewers.map(({ draft }) => draft),
    );
    if (final.ok)
      return {
        value: final.value,
        ...(reviewers.length < models.length && {
          panelCoverage: {
            used: reviewers.length,
            selected: models.length,
            reason,
          },
        }),
      };
    recordReviewMetric("rubberduckReconciliationFallbacks");
    reason =
      failureKind(final.error) === "timeout"
        ? "reconciliation-timeout"
        : "reconciliation-failed";
  }
  return {
    value: lead.draft,
    panelCoverage: { used: 1, selected: models.length, reason },
  };
}
