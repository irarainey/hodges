import type { ApiClient } from "../contracts/api";
import { maxInlineComments } from "../contracts/inline-comments";
import { PullDetailError } from "../repository/errors";
import type { DiagnosticMetrics } from "./diagnostic-details";
import { type FailureReason, isFailureReason } from "./failure";
import type { HostDiagnosticContext } from "./host-diagnostics";
import { isPullActivity, isPullDiagnosticKey } from "./pull-correlation";

const apiActions = {
  listBranches: "list repository branches",
  getBranchHead: "check selected branch tip",
  getBranchTarget: "check branch comparison target",
  getBranchComparison: "compare branch to default",
  generatePullDraft: "generate request title and description",
  reviewBranch: "review branch",
  reviewBranchFile: "review branch file",
  reviewChat: "review conversation",
  getPreferences: "read preferences",
  updatePreferences: "save preferences",
  setReviewConcurrency: "set concurrent review limit",
  listReviewModels: "list review models",
  connectRepository: "connect repository",
  removeRepository: "remove repository",
  clearReviewData: "clear local review data",
  listPullRequests: "list open PRs",
  getOpenPull: "check PR status",
  getPullDetails: "read PR details",
  getFileChange: "read file changes",
  getDescriptionImage: "read PR image",
  getInlineComments: "read PR inline comments",
  getPullComments: "read PR discussion",
  getCommitFiles: "read commit file list",
  summarisePull: "review PR",
  status: "check account status",
  startGitHubSignIn: "start GitHub sign-in",
  checkGitHubSignIn: "check GitHub sign-in",
  cancelGitHubSignIn: "cancel GitHub sign-in",
  signIn: "sign in",
  signOut: "sign out",
  testConnection: "test model connection",
} satisfies Record<keyof ApiClient, string>;

const actions = {
  ...apiActions,
  selectBranch: "select branch",
  removeBranch: "remove selected branch",
  reviewBranchOverview: "rewrite branch overview",
  queueManualBranch: "queue manual branch review",
  queueAutomaticBranch: "queue automatic branch review",
  queueBranchFile: "queue branch file review",
  reviewFile: "review file",
  reviewCommit: "review commit",
  reviewOverview: "review overview",
  restartConversation: "start fresh conversation",
  deleteArchive: "delete archived conversation",
  deleteHistory: "delete conversation from history",
  queueManualPull: "queue manual PR review",
  queueAutomaticPull: "queue automatic PR review",
  queueManualFile: "queue manual file review",
  queueAutomaticFile: "queue automatic file review",
  queueCommit: "queue manual commit review",
  application: "application",
  interfaceError: "interface error",
  unhandledRejection: "unhandled interface promise rejection",
  closeStream: "close response stream",
  openSetup: "open setup",
  cancelRepositoryUpdate: "cancel repository update",
  reuseRepositoryToken: "update other repository tokens",
  reconnectGitHubRepositories: "reconnect GitHub repositories",
  openWorkspace: "open workspace",
  openRepositoryError: "open repository error details",
  filterPullQueue: "filter open PRs",
  filterFilesByRisk: "filter files by risk",
  sortPullList: "sort open PRs",
  toggleFileGroup: "toggle file group",
  matchFileComments: "match file comments",
  toggleCommitFiles: "toggle commit file list",
  showMoreFiles: "show more files",
  toggleOverviewSources: "toggle overview sources",
  openOverviewSource: "open overview source",
  followOverviewChange: "follow overview change",
  nextOverviewSource: "next overview source",
  previousOverviewSource: "previous overview source",
  returnToOverview: "return to overview",
  openDocumentation: "open documentation",
  openProviderPage: "open provider page",
  handOffLink: "hand off external link",
  windowControl: "change window",
  minimizeWindow: "request window minimize",
  toggleWindowMaximize: "request window maximize or restore",
  closeWindow: "request window close",
  quitApplication: "request application quit",
  copyDeviceCode: "copy sign-in code",
  copyText: "copy text",
  cancelRequest: "cancel request",
  unknownRequest: "unrecognized request",
  startModelRuntime: "start model runtime",
  modelAttempt: "model attempt",
  assessFile: "assess file",
  validateFinding: "check review finding",
  assessPull: "assess PR",
  assessBranch: "assess branch",
  combineOverviewGroup: "combine review evidence",
  assessCommit: "assess commit",
  checkDescription: "check PR description",
  answerQuestion: "answer question",
  titleConversation: "generate conversation title",
  draftPull: "summarise overview for request form",
  nameConversation: "name review conversation",
  updateArchiveTitle: "update archive title in background",
  combineModelReviews: "combine model reviews",
  getDiagnostics: "read diagnostic settings",
  chooseDiagnosticFolder: "choose log folder",
  updateDiagnostics: "save diagnostic settings",
  restoreWindow: "restore window position",
  saveWindow: "save window position",
  reviewExecution: "review execution",
  readReviewSnapshot: "read review snapshot",
  renderSplitDiff: "render split diff",
  renderExtendedDiff: "render extended diff",
  prepareFileLink: "prepare file link",
  restoreDivider: "restore divider position",
  saveDivider: "save divider position",
  restoreSidebarLists: "restore sidebar list visibility",
  saveSidebarLists: "save sidebar list visibility",
  restoreZoom: "restore zoom",
  saveZoom: "save zoom",
  restoreTheme: "restore theme",
  saveTheme: "save theme",
  importPreferences: "import old preferences",
  clearOldPreferences: "remove old preferences",
};
export type Activity = keyof typeof actions;

export function isOverviewWrite(action?: Activity) {
  return action === "assessPull" || action === "assessBranch";
}

const outcomes = [
  "started",
  "completed",
  "pending",
  "failed",
  "denied",
  "cancelled",
  "timedOut",
] as const;
export type Outcome = Exclude<(typeof outcomes)[number], "started">;
export interface ActivityRecord {
  source: "web" | "desktop" | "server";
  action: Activity;
  outcome: Outcome | "started";
  operation: number;
  pullKey?: string;
  durationMs?: number;
  httpStatus?: number;
  reason?: FailureReason;
  context?: HostDiagnosticContext;
  metrics?: DiagnosticMetrics;
  commentCounts?: { returned: number; matched: number };
}

function natural(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validCommentCounts(value: unknown) {
  return (
    !!value &&
    typeof value === "object" &&
    Object.keys(value).length === 2 &&
    "returned" in value &&
    natural(value.returned) &&
    value.returned <= maxInlineComments &&
    "matched" in value &&
    natural(value.matched) &&
    value.matched <= value.returned
  );
}

// Renderer IPC is untrusted. Never format a renderer-supplied message, timestamp or path.
export function isRendererRecord(record: unknown): record is ActivityRecord {
  if (!record || typeof record !== "object") return false;
  const { source, action, outcome, operation, durationMs, httpStatus, reason } =
    record as Partial<ActivityRecord>;
  return (
    source === "web" &&
    !("metrics" in record) &&
    !("context" in record) &&
    (!("commentCounts" in record) ||
      (action === "matchFileComments" &&
        outcome === "completed" &&
        validCommentCounts(record.commentCounts))) &&
    typeof action === "string" &&
    Object.hasOwn(actions, action) &&
    (!("pullKey" in record) ||
      (isPullActivity(action) && isPullDiagnosticKey(record.pullKey))) &&
    outcomes.some((value) => value === outcome) &&
    natural(operation) &&
    (durationMs === undefined || natural(durationMs)) &&
    (httpStatus === undefined ||
      (natural(httpStatus) && httpStatus >= 100 && httpStatus <= 599)) &&
    (reason === undefined || isFailureReason(reason))
  );
}

export function diagnosticLine(
  record: ActivityRecord,
  source: ActivityRecord["source"] | "desktop interface" = record.source,
  pr?: string,
) {
  const { action, outcome, operation, durationMs, httpStatus, reason } = record;
  const level =
    outcome === "failed" || outcome === "timedOut"
      ? "ERROR"
      : outcome === "denied"
        ? "WARN "
        : "INFO ";
  const metrics = record.metrics
    ? Object.entries(record.metrics)
        .map(([key, value]) => ` ${key}=${value}`)
        .join("")
    : "";
  const context = record.context
    ? Object.entries(record.context)
        .map(([key, value]) => ` ${key}=${value}`)
        .join("")
    : "";
  const code =
    reason === "unexpected-pr-details" ? ` code=${PullDetailError.code}` : "";
  const counts = record.commentCounts;
  const comments =
    counts && validCommentCounts(counts)
      ? ` returned=${counts.returned} matched=${counts.matched} skipped=${counts.returned - counts.matched}`
      : "";
  return `${new Date().toISOString()} ${level} [${source} #${operation}] ${actions[action]}: ${outcome === "timedOut" ? "timed out" : outcome}${durationMs === undefined ? "" : ` (${durationMs} ms)`}${httpStatus ? ` HTTP ${httpStatus}` : ""}${reason ? ` (${reason})` : ""}${code}${pr ? ` pr=${pr}` : ""}${context}${metrics}${comments}\n`;
}

export function diagnosticConsole(record: ActivityRecord, pr?: string) {
  const line = diagnosticLine(record, record.source, pr).trimEnd();
  if (record.outcome === "failed" || record.outcome === "timedOut")
    console.error(line);
  else console.info(line);
}
