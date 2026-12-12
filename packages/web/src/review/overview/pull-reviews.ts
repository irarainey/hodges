import {
  type ApiClient,
  type CachedFileReport,
  descriptionCheckStatus,
  type PullReport,
  type PullReviewResult,
  type ReviewLength,
  type ReviewOptions,
  type ReviewProgress,
} from "@workspace/core/contracts";
import { type MaybeRefOrGetter, shallowReactive, toValue } from "vue";
import { queueSummary } from "../../api/summary-queue";
import type { SavedTabBadges } from "../../workspace/tab-badges";
import { FileReviewFailures } from "../files/file-failures";

export interface ReviewCount {
  checked: number;
  total: number;
  reused?: number;
}

export interface PullReviewState {
  tabBadges?: SavedTabBadges;
  discussionBadge?: { version: string; total: number; count: number };
  run?: symbol;
  model?: string;
  partial?: boolean;
  level?: PullReport["level"];
  report?: PullReport;
  revision?: string;
  outdatedHead?: string;
  phase?: "files" | "queued" | "running" | "description";
  overviewOnly?: boolean;
  overviewError?: string;
  checkingDescriptionKey?: string;
  pendingDescriptionCheck?: PullReport["descriptionCheck"];
  descriptionError?: string;
  // Present for the lifetime of a whole-PR review, even before its first file.
  files?: Map<string, ReviewProgress>;
  fileFailures?: FileReviewFailures;
  fileCount?: ReviewCount;
  error?: string;
}

type ItemReviewPhase = "queued" | "running";
const activityList = new Intl.ListFormat("en", { type: "conjunction" });

export function reviewActivityLabel(
  pull: PullReviewState["phase"],
  file?: ItemReviewPhase,
  commit?: ItemReviewPhase,
  short = "PR",
) {
  const actions: string[] = [];
  if (pull === "queued") actions.push(`waiting to start the ${short} review`);
  if (pull === "files" || file === "running") actions.push("reviewing files");
  else if (file === "queued") actions.push("waiting to review files");
  if (pull === "running") actions.push("generating an overview");
  if (commit === "running") actions.push("reviewing a commit");
  else if (commit === "queued") actions.push("waiting to review a commit");
  if (pull === "description")
    actions.push(`checking the ${short} title and description`);
  if (actions.length) return `Hodges is ${activityList.format(actions)}…`;
}

export function currentDescriptionCheck(
  state: PullReviewState | undefined,
  key: string | undefined,
) {
  if (
    !key ||
    !state ||
    (state.phase === "description" && state.checkingDescriptionKey === key)
  )
    return;
  const check =
    state.pendingDescriptionCheck ??
    (state.outdatedHead ? undefined : state.report?.descriptionCheck);
  return check?.key === key ? check : undefined;
}

export function currentDescriptionStatus(
  state: PullReviewState | undefined,
  key: string | undefined,
) {
  if (
    key &&
    state?.phase === "description" &&
    state.checkingDescriptionKey === key
  )
    return;
  if (!state?.report && !state?.pendingDescriptionCheck) return;
  return descriptionCheckStatus(currentDescriptionCheck(state, key));
}

export function descriptionProgressLabel(
  state: PullReviewState | undefined,
  key: string | undefined,
  short: string,
) {
  if (!state || !key) return;
  if (state.phase === "description" && state.checkingDescriptionKey === key)
    return `Checking the ${short} title and description…`;
  if (state.files && (state.phase === "queued" || state.phase === "files"))
    return "Waiting for file reviews…";
}

export function reviewableDescriptionKey(
  state?: PullReviewState,
  key?: string,
) {
  return state?.report?.coverage?.reviewed &&
    !state.report.previous &&
    !state.outdatedHead
    ? key
    : undefined;
}

export function missingDescriptionReason(
  state: PullReviewState | undefined,
  key: string | undefined,
  short = "PR",
) {
  if (state?.outdatedHead)
    return `The ${short} has new commits. Review all files again from the ${short} toolbar to check the title and description against them.`;
  if (!key)
    return "The repository did not provide a revision for checking the title and description.";
  const check = state?.report?.descriptionCheck;
  if (check && check.key !== key)
    return "The title or description has changed since the last check.";
  if (state?.report?.previous)
    return `This overview is from a previous review. Review all files again from the ${short} toolbar to check the wording against the current changes and review settings.`;
  if (state?.report?.coverage?.reviewed === 0)
    return "Not checked: no reviewed files to compare.";
  return "The current title and description have not been checked.";
}

// The queue and detail pane share requests for this repository.
export function createPullReviews(
  api: Pick<ApiClient, "summarisePull">,
  repository: string,
  model: MaybeRefOrGetter<string | undefined>,
  generated: (
    result: PullReviewResult,
    number: number,
    scope: "whole" | "overview",
  ) => void,
  length?: ReviewLength,
  options?: (number: number) => ReviewOptions,
  progressed?: (number: number, event: ReviewProgress) => void,
  started?: (
    number: number,
    fresh: boolean,
    trigger: "manual" | "automatic",
  ) => void,
  matchesRevision: (number: number, revision?: string) => boolean = () => true,
  refreshDetails?: (
    number: number,
    signal: AbortSignal,
  ) => Promise<void> | undefined,
) {
  const states = shallowReactive(new Map<number, PullReviewState>());
  const jobs = new Map<
    number,
    { request: AbortController; automatic: boolean }
  >();

  function update(number: number, patch: PullReviewState) {
    states.set(number, { ...states.get(number), ...patch });
  }
  function fileFailuresFor(number: number) {
    const saved = states.get(number)?.fileFailures;
    if (saved) return saved;
    const failures = new FileReviewFailures();
    update(number, { fileFailures: failures });
    return failures;
  }
  function loadPage(keep?: number) {
    for (const number of states.keys()) {
      if (number !== keep && !jobs.has(number)) states.delete(number);
    }
  }
  function cancel(number: number) {
    const job = jobs.get(number);
    if (!job) return;
    job.request.abort();
    jobs.delete(number);
    update(number, {
      phase: undefined,
      overviewOnly: undefined,
      pendingDescriptionCheck: undefined,
      files: undefined,
      fileCount: undefined,
    });
  }
  function cancelAutomatic(number?: number) {
    for (const [id, job] of jobs) {
      if (job.automatic && (number === undefined || id === number)) cancel(id);
    }
  }
  async function review(
    number: number,
    trigger: "manual" | "automatic" = "manual",
    scope: "whole" | "overview" | { descriptionKey: string } = "whole",
  ) {
    if (jobs.has(number)) return;
    const request = new AbortController();
    const requestedModel = toValue(model);
    const displayFile = (file: CachedFileReport): CachedFileReport =>
      requestedModel === toValue(model)
        ? file
        : { ...file, report: { ...file.report, previous: true } };
    const previous = states.get(number);
    const resumeDescription =
      typeof scope === "object" ? scope.descriptionKey : undefined;
    const overviewOnly = scope === "overview";
    const fresh =
      scope === "whole" &&
      trigger === "manual" &&
      !previous?.outdatedHead &&
      !previous?.error &&
      (!previous?.partial || !!previous.report);
    jobs.set(number, { request, automatic: trigger === "automatic" });
    const failures = scope === "whole" ? fileFailuresFor(number) : undefined;
    if (fresh) failures?.clear();
    const files = shallowReactive(new Map<string, ReviewProgress>());
    update(number, {
      phase: resumeDescription ? "description" : "queued",
      overviewOnly,
      checkingDescriptionKey: resumeDescription,
      files: scope === "whole" ? files : undefined,
      ...(!overviewOnly && { error: undefined, descriptionError: undefined }),
      ...(!resumeDescription && { overviewError: undefined }),
      run: Symbol(),
      model: requestedModel,
      ...(scope === "whole" && {
        tabBadges: undefined,
        report: undefined,
        revision: undefined,
        level: undefined,
        partial: false,
      }),
      fileCount: undefined,
    });
    if (scope === "whole") started?.(number, fresh, trigger);
    let completed: PullReviewResult | undefined;
    let reconciling: Promise<void> | undefined;
    let listed: Extract<ReviewProgress, { kind: "files-listed" }> | undefined;
    try {
      const action =
        trigger === "automatic" ? "queueAutomaticPull" : "queueManualPull";
      const queued = { repository, number, signal: request.signal };
      const result = await queueSummary(action, queued, () => {
        if (!resumeDescription)
          update(number, { phase: overviewOnly ? "running" : "files" });
        return api.summarisePull(
          repository,
          number,
          request.signal,
          undefined,
          requestedModel,
          length,
          {
            ...options?.(number),
            fresh: resumeDescription ? trigger === "manual" : fresh,
            ...(resumeDescription && { resumeDescription }),
            ...(overviewOnly && { overviewOnly: true }),
          },
          scope !== "whole"
            ? undefined
            : (event) => {
                if (request.signal.aborted) return;
                if (listed && event.revision !== listed.revision) return;
                if (event.kind === "files-listed") listed = event;
                if (!matchesRevision(number, event.revision)) {
                  if (!listed) return;
                  reconciling ??= refreshDetails?.(number, request.signal);
                }
                if (event.kind === "file-done")
                  event = { ...event, file: displayFile(event.file) };
                if (event.kind === "files-listed") {
                  update(number, {
                    revision: event.revision,
                    fileCount: { checked: 0, total: event.total },
                  });
                } else if (event.kind === "synthesis") {
                  update(number, {
                    phase: "running",
                    fileCount: undefined,
                    pendingDescriptionCheck: event.descriptionCheck,
                  });
                } else if (event.kind === "checking-description") {
                  update(number, {
                    phase: "description",
                    checkingDescriptionKey: event.key,
                    revision: event.revision,
                    fileCount: undefined,
                  });
                } else {
                  const path =
                    event.kind === "file-done" ? event.file.path : event.path;
                  files.set(path, event);
                  if (event.revision) failures?.progressed(event);
                  if (event.kind === "file-done")
                    update(number, { partial: true });
                  if (event.kind !== "file-start") {
                    const count = states.get(number)?.fileCount;
                    if (count)
                      update(number, {
                        fileCount: {
                          ...count,
                          checked: count.checked + 1,
                          ...(event.kind === "file-done" &&
                            event.reused && {
                              reused: (count.reused ?? 0) + 1,
                            }),
                        },
                      });
                  }
                }
                progressed?.(number, event);
              },
        );
      });
      if (reconciling) await reconciling;
      request.signal.throwIfAborted();
      if (result.findings)
        throw new Error("Expected an overview, not a file review.");
      const { fileReviews, revision, headCommit, ...report } = result;
      if (requestedModel !== toValue(model)) report.previous = true;
      if (matchesRevision(number, revision))
        update(number, {
          report,
          revision,
          level: report.level,
          outdatedHead: undefined,
          ...(overviewOnly && { error: undefined }),
        });
      completed = {
        ...result,
        ...report,
        ...(fileReviews && { fileReviews: fileReviews.map(displayFile) }),
      };
    } catch (cause) {
      if (!request.signal.aborted)
        update(number, {
          [resumeDescription
            ? "descriptionError"
            : overviewOnly
              ? "overviewError"
              : "error"]:
            cause instanceof Error
              ? cause.message
              : "Could not complete the review.",
        });
    } finally {
      if (jobs.get(number)?.request === request) {
        jobs.delete(number);
        update(number, {
          phase: undefined,
          overviewOnly: undefined,
          pendingDescriptionCheck: undefined,
          files: undefined,
          fileCount: undefined,
        });
      }
    }
    // A revision mismatch can reload details; the finished job must no longer
    // look active when that load decides whether to restore the host's cache.
    if (completed && typeof scope === "string")
      generated(completed, number, scope);
  }
  function dispose() {
    for (const number of jobs.keys()) cancel(number);
  }
  return {
    states,
    update,
    fileFailuresFor,
    loadPage,
    review,
    cancel,
    cancelAutomatic,
    dispose,
  };
}
