import type {
  PreferenceUpdate,
  WorkspacePreferences,
} from "../config/workspace-preferences";
import type { FileChange } from "../diff/patch";
import type { ActivityRecord } from "../observability/diagnostic-record";
import type { PullPage, PullSummary } from "../pulls/list/item";
import type { RepositoryInput } from "../repository/address";
import type {
  PullDetailError,
  ReviewSupersededError,
} from "../repository/errors";
import type { AuthStatus, Credentials, GitHubChallenge } from "./account";
import type { BranchApi, DesktopBranchApi } from "./branches";
import type { ChatDelta, ReviewChatRequest, ReviewChatResult } from "./chat";
import type { CommitFileList } from "./commit-files";
import type { FileComment, PullComment } from "./inline-comments";
import type { PullOpenUpdate, ReviewedPullDetails } from "./reports";
import type {
  ReviewLength,
  ReviewModel,
  ReviewOptions,
  ReviewProgress,
  ReviewResult,
  ReviewSelection,
} from "./review-options";

export { appName, displayName } from "../config/app";
export type { PullDescription } from "../pulls/context";
export {
  countFileRating,
  emptyFileBreakdown,
  type FileBreakdown,
  isFileBreakdown,
} from "../review/reports/file-breakdown";
export {
  type FileFinding,
  findingKindLabels,
  isFileFinding,
  withinFileFindingLimit,
} from "../review/reports/file-findings";
export { displayOverviewSummary } from "../review/reports/overview-opening";

export const userGuideUrl =
  "https://github.com/irarainey/hodges/blob/main/USERGUIDE.md";

export interface ApiClient extends BranchApi {
  reviewChat(
    url: string,
    subject: number | string,
    request: ReviewChatRequest,
    onText?: (delta: ChatDelta) => void,
  ): Promise<ReviewChatResult>;
  getPreferences(): Promise<WorkspacePreferences | null>;
  updatePreferences(input: PreferenceUpdate): Promise<WorkspacePreferences>;
  setReviewConcurrency(value: number): Promise<void>;
  listReviewModels(): Promise<ReviewModel[]>;
  connectRepository(input: RepositoryInput): Promise<string>;
  removeRepository(url: string): Promise<void>;
  clearReviewData(): Promise<void>;
  listPullRequests(
    url: string,
    page: number,
    model?: string,
    length?: ReviewLength,
    signal?: AbortSignal,
    onPreview?: (page: PullPage) => void,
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
    signal?: AbortSignal,
    onPreview?: (preview: PullOpenUpdate) => void,
  ): Promise<ReviewedPullDetails>;
  getCommitFiles(
    url: string,
    number: number,
    commit: string,
    signal: AbortSignal,
  ): Promise<CommitFileList>;
  getFileChange(
    url: string,
    number: number,
    path: string,
    signal: AbortSignal,
  ): Promise<FileChange>;
  getDescriptionImage(
    url: string,
    number: number,
    key: string,
    signal: AbortSignal,
    fresh?: boolean,
    onCached?: (preview: string) => void,
  ): Promise<string>;
  getInlineComments(
    url: string,
    number: number,
    revision: string,
    signal: AbortSignal,
  ): Promise<FileComment[]>;
  getPullComments(
    url: string,
    number: number,
    signal: AbortSignal,
  ): Promise<PullComment[]>;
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

// Structured replies preserve recovery information across the desktop bridge.
export interface RepositoryFailureReply {
  error: string;
  reconnect?: true;
  retryAfterMs?: number;
  providerStatus?: number;
  staleFileDiff?: true;
  code?: typeof PullDetailError.code | typeof ReviewSupersededError.code;
}
export type RepositoryReply<T> = { value: T } | RepositoryFailureReply;

export interface DiagnosticSettings {
  enabled: boolean;
  directory: string;
  unavailable?: boolean;
}

export interface DesktopBridge
  extends Omit<
      ApiClient,
      | "testConnection"
      | "connectRepository"
      | "reviewChat"
      | "summarisePull"
      | "getFileChange"
      | "getCommitFiles"
      | "getDescriptionImage"
      | "getInlineComments"
      | "getPullComments"
      | "listPullRequests"
      | "getPullDetails"
      | "getOpenPull"
      | keyof BranchApi
    >,
    DesktopBranchApi {
  connectRepository(input: RepositoryInput): Promise<RepositoryReply<string>>;
  reviewChat(
    ...args: Parameters<ApiClient["reviewChat"]>
  ): Promise<RepositoryReply<ReviewChatResult>>;
  getDiagnostics(): Promise<DiagnosticSettings>;
  chooseDiagnosticFolder(): Promise<string | null>;
  updateDiagnostics(
    enabled: boolean,
    directory: string,
  ): Promise<DiagnosticSettings>;
  recordActivity(record: ActivityRecord): void;
  getPullDetails(
    url: string,
    number: number,
    model: string | undefined,
    length: ReviewLength | undefined,
    registerCancel: (cancel: () => void) => void,
    onPreview?: (preview: PullOpenUpdate) => void,
  ): Promise<RepositoryReply<ReviewedPullDetails>>;
  getCommitFiles(
    url: string,
    number: number,
    commit: string,
    registerCancel: (cancel: () => void) => void,
  ): Promise<RepositoryReply<CommitFileList>>;
  listPullRequests(
    url: string,
    page: number,
    model: string | undefined,
    length: ReviewLength | undefined,
    registerCancel: (cancel: () => void) => void,
    onPreview?: (page: PullPage) => void,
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
  getDescriptionImage(
    url: string,
    number: number,
    key: string,
    registerCancel: (cancel: () => void) => void,
    fresh?: boolean,
    cache?: "cached-first" | { tag: string },
  ): Promise<RepositoryReply<string | { cached: string; tag: string } | null>>;
  getInlineComments(
    url: string,
    number: number,
    revision: string,
    registerCancel: (cancel: () => void) => void,
  ): Promise<RepositoryReply<FileComment[]>>;
  getPullComments(
    url: string,
    number: number,
    registerCancel: (cancel: () => void) => void,
  ): Promise<RepositoryReply<PullComment[]>>;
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

export {
  type AuthProvider,
  type AuthStatus,
  type Credentials,
  type GitHubChallenge,
  githubDeviceUrl,
  requiresProviderKey,
  validateCredentials,
} from "./account";
export type {
  AnalysisEngine,
  PullAssessments,
} from "./analysis-engine";
export type {
  BranchComparison,
  BranchFile,
  BranchHead,
  BranchPage,
  BranchReview,
  BranchTargetTip,
  PullDraft,
} from "./branches";

export {
  type ChatDelta,
  isReviewChatId,
  type LineChatSelection,
  maxResumeIds,
  needsConversationTitle,
  type ReviewChatInput,
  type ReviewChatRequest,
  type ReviewChatResult,
  type ReviewChatSummary,
  type ReviewChatTurn,
} from "./chat";
export {
  fileConversation,
  isCurrentConversation,
  resumeConversation,
} from "./chat-resume";
export {
  type CommitFileList,
  checkCommitFiles,
  filesFromPullComparison,
} from "./commit-files";
export {
  type FileComment,
  type InlineComment,
  isInlineComment,
  isInlineCommentRevision,
  isInlineComments,
  isPullComments,
  type PullComment,
} from "./inline-comments";
export {
  isOverviewSources,
  type OverviewSources,
  type OverviewStep,
  sourceExcerpt,
  sourceRange,
  splitOverviewSummary,
} from "./overview-sources";
export {
  type CachedFileReport,
  type CommitAuditEntry,
  type DescriptionVerdict,
  descriptionCheckStatus,
  descriptionVerdicts,
  type FileReport,
  isDescriptionExplanation,
  isDescriptionNote,
  isDescriptionVerdict,
  isReviewNarrative,
  type PanelCoverage,
  type PullOpenPreview,
  type PullOpenUpdate,
  type PullReport,
  type ReviewedPullDetails,
  type ReviewReport,
  usedFileContents,
} from "./reports";
export {
  type BatchProgress,
  defaultReviewConcurrency,
  defaultReviewLength,
  type PullReviewResult,
  type ReviewBudget,
  type ReviewLength,
  type ReviewModel,
  type ReviewOptions,
  type ReviewProgress,
  type ReviewResult,
  type ReviewSelection,
  reviewBudget,
  reviewConcurrency,
  reviewLengths,
} from "./review-options";
