import type { PanelCoverage } from "../../contracts/reports";
import { recordHandledException } from "../../observability/host-diagnostics";
import { recordReviewMetric } from "../../observability/review-metrics";
import { ReviewModelsUnavailableError } from "../reports/errors";
import {
  ModelRetryDeferredError,
  ReviewError,
  ReviewFormatError,
  ReviewTimeoutError,
} from "../reports/parse";
import type { SessionReviewSlots } from "../scheduler";
import type { Reviewers } from "./available";
import {
  isReviewInterruption,
  ModelRetryBudget,
  reviewFailureKind,
  waitForModelRetry,
} from "./retries";

type Attempt<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Run independent reviews, then ask the lead to reconcile the validated drafts. */
export async function reviewWithModels<T>(
  selection: readonly string[] | Reviewers,
  slots: SessionReviewSlots,
  signal: AbortSignal,
  assess: (
    model: string | undefined,
    ...drafts: [] | [readonly T[]]
  ) => Promise<T>,
  {
    onStart,
    reportModel,
    retryFileFormat,
  }: {
    onStart?: () => Promise<void>;
    reportModel?: (value: T) => string | undefined;
    retryFileFormat?: boolean;
  } = {},
): Promise<{ value: T; panelCoverage?: PanelCoverage; usedModels?: string[] }> {
  const { models, unavailable: skipped } =
    typeof selection === "function"
      ? await selection()
      : { models: selection, unavailable: [] };
  const selected = models.length + skipped.length;
  const unavailable = [...skipped];
  function coverage(used: number, reason: PanelCoverage["reason"]) {
    return used < selected
      ? {
          panelCoverage: {
            used,
            selected,
            reason,
            ...(unavailable.length && { unavailableModels: unavailable }),
          },
        }
      : {};
  }
  function contributors(results: { draft: T; model?: string }[]) {
    if (!reportModel) return {};
    const ids = results.flatMap(
      ({ draft, model }) => reportModel(draft) ?? model ?? [],
    );
    return ids.length ? { usedModels: [...new Set(ids)] } : {};
  }
  let started: Promise<void> | undefined;
  const start = async () => {
    if (onStart) {
      started ??= onStart();
      await started;
    }
    signal.throwIfAborted();
  };
  const single = models.length <= 1;
  async function stage(
    ids: readonly (string | undefined)[],
    ...drafts: [] | [readonly T[]]
  ) {
    let pending = ids.map((_, i) => i);
    const budgets = ids.map(() => new ModelRetryBudget());
    const results: Attempt<T>[] = [];
    for (;;) {
      const attempts = await Promise.allSettled(
        pending.map(async (i): Promise<Attempt<T>> => {
          const previous = results[i];
          if (previous && !previous.ok) {
            try {
              await waitForModelRetry(
                budgets[i].used - 1,
                signal,
                previous.error,
              );
            } catch (error) {
              if (error instanceof ModelRetryDeferredError)
                return { ok: false, error };
              throw error;
            }
          }
          return slots.runModel(
            signal,
            start,
            async (): Promise<Attempt<T>> => {
              if (previous)
                recordReviewMetric(
                  single ? "singleModelRetries" : "rubberduckRetries",
                );
              try {
                return {
                  ok: true,
                  value: await budgets[i].run(() => assess(ids[i], ...drafts)),
                };
              } catch (error) {
                signal.throwIfAborted();
                if (isReviewInterruption(error)) throw error;
                recordHandledException("model-attempt", error);
                return { ok: false, error };
              }
            },
          );
        }),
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
        // A file can start a fresh session after an unsuccessful correction;
        // both attempts draw from this reviewer's existing retry budget.
        if (
          single &&
          r.error instanceof ReviewError &&
          !(retryFileFormat && r.error instanceof ReviewFormatError)
        )
          return false;
        const kind = reviewFailureKind(r.error);
        if (kind !== "transient" && !(kind === "timeout" && !hasDraft))
          return false;
        if (budgets[i].takeRetry()) return true;
        if (retryFileFormat && r.error instanceof ReviewFormatError)
          results[i] = {
            ok: false,
            error: new ReviewFormatError(r.error.correction, r.error.kind, {
              retries: budgets[i].used,
              cause: r.error,
            }),
          };
        return false;
      });
      if (!pending.length) return results;
    }
  }
  const completed = await stage(models.length ? models : [undefined]);
  for (const [i, result] of completed.entries()) {
    if (
      !result.ok &&
      result.error instanceof ReviewModelsUnavailableError &&
      models[i]
    )
      unavailable.push(models[i]);
  }
  if (unavailable.length && completed.every((result) => !result.ok)) {
    if (unavailable.length === selected)
      throw new ReviewModelsUnavailableError(unavailable);
    throw new ReviewError(
      `Currently unavailable on GitHub Copilot: ${unavailable.join(", ")}. The remaining models did not return a usable review. Retry or choose another model in Preferences → Models.`,
    );
  }
  if (completed.every((r) => !r.ok && reviewFailureKind(r.error) === "timeout"))
    throw new ReviewTimeoutError();
  if (single) {
    const [result] = completed;
    if (!result.ok) throw result.error;
    if (unavailable.length) recordReviewMetric("rubberduckPartialPanels");
    return {
      value: result.value,
      ...contributors([{ draft: result.value, model: models[0] }]),
      ...coverage(1, "unavailable"),
    };
  }
  const reviewers = completed.flatMap((result, i) =>
    result.ok ? [{ model: models[i], draft: result.value }] : [],
  );
  const [lead] = reviewers;
  if (!lead) {
    for (const result of completed)
      if (!result.ok && result.error instanceof ModelRetryDeferredError)
        throw result.error;
    const first = completed[0];
    if (!first.ok && first.error instanceof ReviewError) throw first.error;
    throw new ReviewError(
      "None of the selected models returned a usable review. Retry or check the models in Preferences.",
    );
  }
  if (reviewers.length < selected)
    recordReviewMetric("rubberduckPartialPanels");
  let reason: PanelCoverage["reason"] = completed.some(
    (r) => !r.ok && reviewFailureKind(r.error) === "timeout",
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
        ...contributors([
          ...reviewers,
          { draft: final.value, model: lead.model },
        ]),
        ...coverage(reviewers.length, reason),
      };
    recordReviewMetric("rubberduckReconciliationFallbacks");
    reason =
      reviewFailureKind(final.error) === "timeout"
        ? "reconciliation-timeout"
        : "reconciliation-failed";
  }
  return {
    value: lead.draft,
    ...contributors([lead]),
    ...coverage(1, reason),
  };
}
