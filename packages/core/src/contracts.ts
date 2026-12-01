import { type FileFinding, maxFindingChars } from "./file-findings";
import type {
  CommentDraft,
  CommentTarget,
  RiskAssessment,
} from "./pull-requests";
import type { RiskLevel, RiskScores } from "./risk";
import type {
  PreferenceUpdate,
  WorkspacePreferences,
} from "./workspace-preferences";

export { appName, displayName } from "./constants";
export {
  type FileFinding,
  findingKindLabels,
  isFileFinding,
  withinFileFindingLimit,
} from "./file-findings";

import type { FileChange, FileSelection, ReviewPatch } from "./file-change";
import type { PullDetails } from "./pull-details";
import type { PullEvidence } from "./pull-synthesis";
import type {
  PullFeedback,
  PullPage,
  PullSummary,
  PullVersions,
  RepositoryInput,
} from "./repositories";

export type Credentials =
  | { mode: "github"; token: string }
  | {
      mode: "byok";
      provider: "openai" | "anthropic" | "azure";
      baseUrl: string;
      apiKey: string;
      model: string;
    };

export type AuthStatus = {
  mode: "signed-out" | Credentials["mode"];
  githubInstallationUrl?: string;
  login?: string;
  needsReconnect?: true;
  provider?: Extract<Credentials, { mode: "byok" }>["provider"];
  model?: string;
};

export const githubDeviceUrl = "https://github.com/login/device";
export const userGuideUrl =
  "https://github.com/irarainey/hodges/blob/main/USERGUIDE.md";
export type GitHubChallenge = {
  userCode: string;
  intervalSeconds: number;
  expiresInSeconds: number;
};

export interface AuthProvider {
  read(): Promise<Credentials | null>;
  write(credentials: Credentials | null): Promise<void>;
}

export function isReviewNarrative(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const paragraphs = value.split("\n\n");
  return (
    paragraphs.length === 2 &&
    paragraphs.every(
      (text) =>
        text.length > 0 &&
        text === text.trim() &&
        !/[\r\n]|^(?:#{1,6}\s|[-+*]\s|\d+[.)]\s|>|```|~~~)/u.test(text) &&
        !/^(?:\*\*|__)?(?:what changed|why this rating|summary)(?:\*\*|__)?\s*(?::|$)/iu.test(
          text,
        ),
    )
  );
}

export interface PanelCoverage {
  used: number;
  selected: number;
  reason:
    | "timeout"
    | "unavailable"
    | "reconciliation-timeout"
    | "reconciliation-failed";
}

interface ReviewSummary {
  reviewedAt?: number;
  usedModels?: string[];
  panelCoverage?: PanelCoverage;
  chatId?: string;
  previous?: true;
  model?: string;
  summary: string;
  scores: RiskScores;
  level: RiskLevel | "unrated";
  partialDiff?: true;
}
export interface FileReport extends ReviewSummary {
  reviewedChunks?: number;
  contentsDiff?: true;
  context?: "whole-file" | "deleted";
  findingCheck?: "local" | "related";
  findings: FileFinding[];
  coverage?: never;
}
export const descriptionVerdicts = [
  "Clear",
  "Good description",
  "Misleading",
  "Incorrect",
] as const;
export type DescriptionVerdict = (typeof descriptionVerdicts)[number];
export function isDescriptionVerdict(
  value: unknown,
): value is DescriptionVerdict {
  return descriptionVerdicts.some((verdict) => verdict === value);
}
export interface PullReport extends ReviewSummary {
  findings?: never;
  descriptionCheck?: {
    key: string;
    verdict: DescriptionVerdict | null;
    timedOut?: true;
    panelCoverage?: PanelCoverage;
  };
  coverage?: {
    listed: number;
    reviewed: number;
    reusedFiles?: number;
    contextualFiles?: number;
    overviewContextFiles?: number;
    excludedFiles?: number;
    failedReviews?: number;
    partialDiffs: number;
    listTruncated: boolean;
    metadataPartial?: boolean;
    digest?: {
      bySeverity: Partial<
        Record<RiskLevel | "unrated" | "unavailable" | "failed", number>
      >;
      omittedFileDetails: number;
      omittedSeriousFiles?: number;
    };
  };
}
export type ReviewReport = FileReport | PullReport;

export function usedFileContents(
  report: Pick<FileReport, "context" | "findingCheck" | "contentsDiff">,
) {
  return (
    report.contentsDiff ||
    report.context === "whole-file" ||
    report.findingCheck === "related"
  );
}

export interface ReviewChatTurn {
  question: string;
  answer: string;
}
export function isReviewChatId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(?:[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(value)
  );
}
export interface ReviewChatSummary {
  id: string;
  label: string;
  commit?: string;
  lineRevision?: string;
  updatedAt: number;
}
export interface LineChatSelection extends FileSelection {
  revision: string;
  // Unified ranges use patch row indices; split ranges use source line numbers.
  side: "unified" | "before" | "after";
  start: number;
  end: number;
}
export type ReviewChatRequest =
  | { action: "list" }
  | { action: "lines"; selection: LineChatSelection; model?: string }
  | { action: "read"; id: string }
  | { action: "ask"; id: string; question: string; expectedTurns: number };
// null starts a retry: discard the preceding attempt's partial text.
export type ChatDelta = string | null;
export interface ReviewChatResult {
  threads?: ReviewChatSummary[];
  thread?: ReviewChatSummary & {
    turns: ReviewChatTurn[];
    reviewSummary: string;
    head?: string;
  };
}
export interface ReviewChatInput {
  evidence: object;
  recentTurns: ReviewChatTurn[];
  question: string;
}

export interface ReviewModel {
  id: string;
  name: string;
  provider?: string;
}
export const defaultReviewConcurrency = 8;
export const reviewConcurrency = 12;
export const reviewLengths = ["short", "medium", "long"] as const;
export type ReviewLength = (typeof reviewLengths)[number];
export const defaultReviewLength: ReviewLength = "medium";
const reviewBudgets = {
  file: { short: [175, 1400], medium: [275, 1750], long: [475, 2800] },
  commit: { short: [250, 1500], medium: [350, 1800], long: [550, 2800] },
  "whole PR": { short: [300, 1800], medium: [450, 2300], long: [750, 3800] },
} as const;

export function reviewBudget(
  scope: "file" | PullEvidence["scope"],
  length: ReviewLength = defaultReviewLength,
  evidence?: Pick<PullEvidence, "coverage" | "reviewedChangedLines">,
) {
  const overall = scope !== "file";
  const [baseWords, baseTokens] = reviewBudgets[scope][length];
  let scale = 1;
  if (overall && evidence) {
    const {
      coverage: { reviewed },
      reviewedChangedLines,
    } = evidence;
    if (reviewed >= 25 || reviewedChangedLines >= 600) scale = 2;
    else if (reviewed >= 8 || reviewedChangedLines >= 150) scale = 1.5;
  }
  const words = baseWords * scale;
  return {
    scope,
    length,
    summary: { max: words, chars: words * 12 },
    reasonChars: overall ? 160 : maxFindingChars,
    maxOutputTokens: baseTokens * scale,
  };
}
export type ReviewBudget = ReturnType<typeof reviewBudget>;

export interface CachedFileReport {
  path: string;
  fingerprint: string;
  report: FileReport;
  discussed?: true;
}

export type ReviewProgress = { revision?: string } & (
  | { kind: "files-listed"; total: number }
  | {
      kind: "file-start";
      path: string;
      chunk?: { completed: number; total: number };
    }
  | { kind: "file-unavailable"; path: string; reason?: string }
  | { kind: "file-error"; path: string; message: string }
  | { kind: "file-done"; file: CachedFileReport; reused?: true }
  | { kind: "synthesis" }
  | {
      kind: "checking-description";
      report: PullReport;
      key: string;
      headCommit?: string;
    }
);

export interface ReviewOptions {
  fresh?: boolean;
  resumeDescription?: string;
  concurrency?: number;
  snapshot?: string;
}

export type ReviewSelection = FileSelection | { commit: string; path?: never };

export interface PullReviewResult extends PullReport {
  headCommit?: string;
  fileReviews?: CachedFileReport[];
  revision?: string;
}
export type ReviewResult = FileReport | PullReviewResult;

export interface CommitAuditEntry {
  id: string;
  report: PullReport;
  reviewedAt?: number;
}

export interface ReviewedPullDetails
  extends PullDetails,
    PullFeedback,
    PullVersions {
  snapshot?: string;
  descriptionKey?: string;
  cached?: {
    outdatedHead?: string;
    pull?: PullReport;
    files: CachedFileReport[];
    commitHistory?: CommitAuditEntry[];
    commits?: (
      | { id: string; report: PullReport; error?: never }
      | { id: string; error: string; report?: never }
    )[];
  };
}

export type PullAssessments = Pick<
  AnalysisEngine,
  | "summariseFile"
  | "summarisePull"
  | "checkDescription"
  | "combineFileSummaries"
> & { prepareRuntime?(): Promise<void> };

export interface AnalysisEngine {
  combineFileSummaries?(
    credentials: Credentials,
    path: string,
    summaries: string[],
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ): Promise<{ summary: string; model?: string }>;
  checkDescription?(
    credentials: Credentials,
    evidence: PullEvidence,
    overview: string,
    signal: AbortSignal,
    model?: string,
    guidance?: string,
    drafts?: readonly DescriptionVerdict[],
  ): Promise<DescriptionVerdict>;
  answerReview(
    credentials: Credentials,
    input: ReviewChatInput,
    signal: AbortSignal,
    model?: string,
    onText?: (delta: string) => void,
    guidance?: string,
  ): Promise<string>;
  withPullReview?<T>(
    credentials: Credentials,
    signal: AbortSignal,
    run: (assessments: PullAssessments) => Promise<T>,
    isolateConcurrent?: boolean,
  ): Promise<T>;
  listReviewModels(
    credentials: Credentials,
    signal: AbortSignal,
  ): Promise<ReviewModel[]>;
  summariseFile(
    credentials: Credentials,
    change: ReviewPatch,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
    drafts?: readonly FileReport[],
  ): Promise<FileReport>;
  summarisePull(
    credentials: Credentials,
    evidence: PullEvidence,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
    drafts?: readonly PullReport[],
  ): Promise<PullReport>;
  draftComment(
    target: CommentTarget,
    assessment: RiskAssessment,
  ): Promise<CommentDraft | null>;
  testConnection(
    credentials: Credentials,
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void>;
}

export interface ApiClient {
  reviewChat(
    url: string,
    number: number,
    request: ReviewChatRequest,
    onText?: (delta: ChatDelta) => void,
  ): Promise<ReviewChatResult>;
  getPreferences(): Promise<WorkspacePreferences | null>;
  updatePreferences(input: PreferenceUpdate): Promise<WorkspacePreferences>;
  setReviewConcurrency(value: number): Promise<void>;
  listReviewModels(): Promise<ReviewModel[]>;
  connectRepository(input: RepositoryInput): Promise<string>;
  removeRepository(url: string): Promise<void>;
  listPullRequests(
    url: string,
    page: number,
    model?: string,
    length?: ReviewLength,
  ): Promise<PullPage>;
  getOpenPull(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
  ): Promise<PullSummary | null>;
  getPullDetails(
    url: string,
    number: number,
    model?: string,
    length?: ReviewLength,
  ): Promise<ReviewedPullDetails>;
  getFileChange(
    url: string,
    number: number,
    path: string,
    signal: AbortSignal,
  ): Promise<FileChange>;
  summarisePull(
    url: string,
    number: number,
    signal: AbortSignal,
    selection?: ReviewSelection,
    model?: string,
    length?: ReviewLength,
    options?: ReviewOptions,
    onProgress?: (event: ReviewProgress) => void,
  ): Promise<ReviewResult>;
  status(): Promise<AuthStatus>;
  startGitHubSignIn(): Promise<GitHubChallenge>;
  checkGitHubSignIn(): Promise<boolean>;
  cancelGitHubSignIn(): Promise<void>;
  signIn(credentials: Credentials): Promise<void>;
  signOut(): Promise<void>;
  testConnection(
    onText: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void>;
}

// Structured replies preserve recovery information across Electron's context bridge.
export type RepositoryReply<T> =
  | { value: T }
  | { error: string; reconnect?: true; staleFileDiff?: true };

// Electron can proxy callbacks across contextBridge, but not AbortSignal.
export interface DesktopBridge
  extends Omit<
    ApiClient,
    | "testConnection"
    | "summarisePull"
    | "getFileChange"
    | "listPullRequests"
    | "getOpenPull"
  > {
  listPullRequests(
    ...args: Parameters<ApiClient["listPullRequests"]>
  ): Promise<RepositoryReply<PullPage>>;
  getOpenPull(
    ...args: Parameters<ApiClient["getOpenPull"]>
  ): Promise<RepositoryReply<PullSummary | null>>;
  getFileChange(
    url: string,
    number: number,
    path: string,
    registerCancel: (cancel: () => void) => void,
  ): Promise<RepositoryReply<FileChange>>;
  summarisePull(
    url: string,
    number: number,
    registerCancel: (cancel: () => void) => void,
    selection?: ReviewSelection,
    model?: string,
    length?: ReviewLength,
    options?: ReviewOptions,
    onProgress?: (event: ReviewProgress) => void,
  ): Promise<RepositoryReply<ReviewResult>>;
  controlWindow(
    action: "minimize" | "toggle-maximize" | "close" | "quit",
  ): Promise<void>;
  copyGitHubUserCode(displayedCode: string): Promise<void>;
  testConnection(
    onText: (text: string) => void,
    registerCancel: (cancel: () => void) => void,
  ): Promise<void>;
}

export function validateCredentials(input: unknown): Credentials {
  if (!input || typeof input !== "object")
    throw new Error("Invalid credentials");
  const value: Record<string, unknown> = { ...input };
  function field(key: string) {
    const s = value[key];
    if (typeof s !== "string" || !s.trim() || s.length > 8192)
      throw new Error(`Invalid ${key}`);
    return s.trim();
  }
  if (value.mode === "github") return { mode: "github", token: field("token") };
  const provider = value.provider;
  if (
    value.mode !== "byok" ||
    (provider !== "openai" && provider !== "azure" && provider !== "anthropic")
  )
    throw new Error("Invalid provider");
  const url = new URL(field("baseUrl"));
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("Invalid base URL");
  if (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    throw new Error("Remote providers require HTTPS");
  return {
    mode: "byok",
    provider,
    baseUrl: url.href.replace(/\/$/, ""),
    apiKey: field("apiKey"),
    model: field("model"),
  };
}
