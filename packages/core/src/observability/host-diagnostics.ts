import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";
import type { Credentials } from "../contracts/account";
import type { ReviewReport } from "../contracts/reports";
import type { RepositoryGrant } from "../repository/address";
import {
  PullDetailError,
  type PullDetailField,
  RepositoryError,
} from "../repository/errors";
import { RepositoryRateLimitError } from "../repository/rate-limit";
import { scorecardProfile, scorecards } from "../review/reports/risk";
import type { Activity, FinishActivity } from "./activity-log";
import { exceptionDetails } from "./exception-details";
import { type FailureReason, failureReason } from "./failure";
import { isPullDiagnosticKey } from "./pull-correlation";
import { pagePillCounts, pullPillDetails } from "./pull-pills";

export { diagnosticHeader } from "./diagnostic-header";

// Model IDs can be private deployment names, even when syntactically valid.
const publicModels = new Set([
  "gpt-4o",
  "gpt-4.1",
  "gpt-5",
  "gpt-5-mini",
  "gpt-5-codex",
  "gpt-5.1",
  "gpt-5.1-codex",
  "gpt-5.1-codex-mini",
  "gpt-5.1-codex-max",
  "gpt-5.2",
  "gpt-5.2-codex",
  "gpt-5.3-codex",
  "gpt-5.4",
  "gpt-5.4-mini",
  "gpt-5.5",
  "claude-haiku-4.5",
  "claude-sonnet-4",
  "claude-sonnet-4.5",
  "claude-sonnet-4.6",
  "claude-opus-4.5",
  "claude-opus-4.6",
  "claude-opus-4.7",
  "gemini-2.5-pro",
  "gemini-3-pro-preview",
  "gemini-3-flash-preview",
  "gemini-3.1-pro-preview",
]);
function modelLabel(model: string) {
  return publicModels.has(model) ? model : "custom-or-unlisted";
}

export interface HostDiagnosticContext
  extends Omit<ReturnType<typeof exceptionDetails>, "field">,
    Partial<ReturnType<typeof pullPillDetails>>,
    Partial<ReturnType<typeof pagePillCounts>>,
    Partial<NonNullable<PullDetailError["azureChange"]>> {
  provider?: "github" | "gitlab" | "azure-devops";
  repositoryAuth?: RepositoryGrant["auth"];
  account?:
    | "signed-out"
    | "copilot"
    | "byok-openai"
    | "byok-anthropic"
    | "byok-azure";
  selectedModels?: string;
  usedModels?: string;
  riskLevel?: ReviewReport["level"];
  riskAreas?: string;
  field?: PullDetailField | ReturnType<typeof exceptionDetails>["field"];
  expected?: PullDetailError["expected"];
  received?: PullDetailError["received"];
  providerStatus?: number;
  providerOperation?: PullDetailError["providerOperation"];
  handled?: string;
  lastHandled?: string;
  stage?: "model-call" | "model-result";
  retry?: number;
  modelTask?: Activity;
  reviewRun?: number;
  assessment?: number;
  fileOrdinal?: number;
  attemptKind?:
    | "initial"
    | "format-correction"
    | "fresh-session"
    | "schema-fallback";
  reviewScope?:
    | "whole"
    | "overview-only"
    | "file"
    | "commit"
    | "description"
    | "branch"
    | "branch-file"
    | "branch-overview-only";
  freshRequested?: "yes" | "no";
  azureReviewerList?: "complete" | "partial" | "unavailable";
  discussionComments?: number;
  unplacedComments?: number;
  azureMissingSpan?: number;
  azureMissingIteration?: number;
  azureOtherComparison?: number;
  azureRestoredLines?: number;
  azureViewerVote?:
    | "approved"
    | "not-approved"
    | "not-listed"
    | "identity-unknown"
    | "unknown";
}

type Scope = {
  pullKey?: string;
  context: HostDiagnosticContext;
  failure?: HostDiagnosticContext;
  reason?: FailureReason;
  handled: Map<string, number>;
};
const active = new AsyncLocalStorage<Scope>();

export function currentPullKey() {
  return active.getStore()?.pullKey;
}

export function withHostDiagnostics<T>(
  run: () => T,
  pullKey = currentPullKey(),
) {
  return active.run({ pullKey, context: {}, handled: new Map() }, run);
}

// Only the destination knows the salt. Even a valid renderer-supplied digest
// must never be printed directly or become a cross-workspace identifier.
export function diagnosticPullLabels() {
  const salt = randomBytes(32);
  return (key: string | undefined, workspace = "") => {
    if (!isPullDiagnosticKey(key)) return;
    return createHmac("sha256", salt)
      .update(workspace)
      .update("\0")
      .update(key)
      .digest("hex")
      .slice(0, 24);
  };
}

export function recordRepositoryContext(
  provider: "github" | "gitlab" | "azure",
  auth: RepositoryGrant["auth"],
  credentials: Credentials,
) {
  const context = active.getStore()?.context;
  if (!context) return;
  context.provider = provider === "azure" ? "azure-devops" : provider;
  context.repositoryAuth = auth === "github" ? "github" : "token";
  recordAccountContext(credentials);
}

export function recordAccountContext(credentials?: Credentials | null) {
  const context = active.getStore()?.context;
  if (!context) return;
  context.account = !credentials
    ? "signed-out"
    : credentials.mode === "github"
      ? "copilot"
      : credentials.provider === "azure"
        ? "byok-azure"
        : credentials.provider === "anthropic"
          ? "byok-anthropic"
          : "byok-openai";
}

export function recordSelectedModels(
  models: string[],
  credentials: Credentials,
) {
  const context = active.getStore()?.context;
  if (context)
    context.selectedModels = models.length
      ? models.map(modelLabel).join(",")
      : credentials.mode === "byok"
        ? modelLabel(credentials.model)
        : "provider-default";
}

export function recordReviewRequest(
  reviewScope: NonNullable<HostDiagnosticContext["reviewScope"]>,
  fresh: boolean,
) {
  const context = active.getStore()?.context;
  if (context) {
    context.reviewScope = reviewScope;
    context.freshRequested = fresh ? "yes" : "no";
  }
}

export function recordPullPills(pull: Parameters<typeof pullPillDetails>[0]) {
  const context = active.getStore()?.context;
  if (context) Object.assign(context, pullPillDetails(pull));
}

export function recordCommentCount(
  field:
    | "discussionComments"
    | "unplacedComments"
    | "azureMissingSpan"
    | "azureMissingIteration"
    | "azureOtherComparison"
    | "azureRestoredLines",
  count: number,
) {
  const context = active.getStore()?.context;
  if (context && Number.isSafeInteger(count) && count >= 0)
    context[field] = count;
}

export function recordPagePills(items: Parameters<typeof pagePillCounts>[0]) {
  const context = active.getStore()?.context;
  if (context) Object.assign(context, pagePillCounts(items));
}

export function recordAzureApproval(
  list: NonNullable<HostDiagnosticContext["azureReviewerList"]>,
  vote: NonNullable<HostDiagnosticContext["azureViewerVote"]>,
) {
  const scope = active.getStore();
  // A list operation reads several PRs concurrently; only report individual
  // evidence on a PR-scoped operation, never the last worker to finish.
  if (scope?.pullKey) {
    scope.context.azureReviewerList = list;
    scope.context.azureViewerVote = vote;
  }
}

export function recordUsedModel(model?: string) {
  const context = active.getStore()?.context;
  if (!context || !model) return;
  const labels = new Set(context.usedModels?.split(","));
  labels.add(modelLabel(model));
  context.usedModels = [...labels].join(",");
}

export function recordReviewResult(report: ReviewReport) {
  const context = active.getStore()?.context;
  if (!context) return;
  for (const level of [
    "ok",
    "low",
    "medium",
    "risky",
    "dangerous",
    "unrated",
  ] as const) {
    if (level === report.level) context.riskLevel = level;
  }
  for (const model of report.usedModels ?? []) recordUsedModel(model);
  recordUsedModel(report.model);
  const scores: Record<string, { score: number | null }> = report.scores;
  context.riskAreas =
    Object.keys(scorecards[scorecardProfile(report.scores)])
      .filter((key) => (scores[key]?.score ?? 0) > 0)
      .join(",") || (report.level === "unrated" ? "unrated" : "none");
}

function providerStatus(error: unknown) {
  if (error instanceof RepositoryRateLimitError) return error.providerStatus;
  const status = error instanceof RepositoryError ? error.status : undefined;
  return status !== undefined &&
    Number.isInteger(status) &&
    status >= 100 &&
    status <= 599
    ? status
    : undefined;
}

// A handler may turn an exception into a public HTTP/IPC reply. Retain only
// the safe classification until its real terminal outcome is known.
export function noteHostFailure(error: unknown) {
  const scope = active.getStore();
  if (!scope) return;
  scope.reason = failureReason(error);
  const failure: HostDiagnosticContext = exceptionDetails(error);
  scope.failure = failure;
  if (error instanceof PullDetailError) {
    if (error.providerOperation)
      failure.providerOperation = error.providerOperation;
    failure.field = error.field;
    if (error.expected) failure.expected = error.expected;
    if (error.received) failure.received = error.received;
    Object.assign(failure, error.azureChange);
  }
  const status = providerStatus(error);
  if (status !== undefined) failure.providerStatus = status;
}

// An IPC error reply no longer contains the original exception.
export function notedFailureOutcome() {
  const reason = active.getStore()?.reason;
  return reason === "aborted"
    ? "cancelled"
    : reason === "timeout"
      ? "timedOut"
      : "failed";
}

type Recovery =
  | "feedback"
  | "branch-comparison"
  | "pull-metadata"
  | "file-context"
  | "file-diff"
  | "restore-review"
  | "model-attempt"
  | "model-catalog"
  | "model-format"
  | "model-warmup"
  | "description-check"
  | "file-review"
  | "overview-rating"
  | "access-probe"
  | "chat-retry"
  | "account-profile"
  | "model-shutdown";

export function recordHandledException(stage: Recovery, error: unknown) {
  const scope = active.getStore();
  if (!scope) return;
  const counts = scope.handled;
  const status = providerStatus(error);
  const key = `${stage}:${failureReason(error)}${status ? `:${status}` : ""}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
  const {
    exception,
    field,
    scoreArea,
    rule,
    description,
    raisedAt,
    observedAt,
  } = exceptionDetails(error);
  scope.context.lastHandled = [
    stage,
    exception,
    field && `field:${field}`,
    scoreArea && `scoreArea:${scoreArea}`,
    rule,
    description,
    raisedAt
      ? `raisedAt:${raisedAt}`
      : observedAt && `observedAt:${observedAt}`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function hostFinish(finish: FinishActivity): FinishActivity {
  const scope = active.getStore();
  if (!scope) return finish;
  return (outcome, status, cause, details) => {
    if (cause !== undefined) active.run(scope, () => noteHostFailure(cause));
    const context = { ...scope.context, ...scope.failure };
    if (scope.handled.size)
      context.handled = [...scope.handled]
        .map(([key, count]) => `${key}(${count})`)
        .join(",");
    finish(outcome, status, cause, {
      ...details,
      context,
      reason: scope.reason,
    });
  };
}
