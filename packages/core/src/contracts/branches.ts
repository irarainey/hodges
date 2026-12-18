import type { CommitSummary, DetailList, FileSummary } from "../pulls/context";
import type { RepositoryReply } from "./api";
import type { CachedFileReport, FileReport, PullReport } from "./reports";
import type {
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
} from "./review-options";

export interface BranchPage {
  defaultBranch: string;
  branches: string[];
  more: boolean;
  cursor?: string;
}

export interface BranchTargetTip {
  name: string;
  head: string;
}

export interface BranchHead {
  head: string;
  mayRestore: boolean;
}

export interface BranchFile extends FileSummary {
  patch?: string;
  fingerprint?: string;
  partial: boolean;
  /** The aggregate budget omitted the preview. A targeted read can try this file on its own. */
  deferred?: true;
  /** Only present with a verified complete fingerprint for a deferred patch. */
  fullChangedLines?: number;
}

export interface BranchComparison {
  branch: string;
  defaultBranch: string;
  head: string;
  base: string;
  mergeBase: string;
  revision: string;
  files: DetailList<BranchFile>;
  commits: DetailList<CommitSummary>;
  cached?: BranchFileBatch & { overview?: PullReport };
}

export interface BranchFileBatch {
  files: CachedFileReport[];
  /** Still verified for this diff, but not evidence for the latest overview. */
  retainedFiles?: CachedFileReport[];
}

export interface BranchReview {
  revision: string;
  overview: PullReport;
  files: { path: string; report: FileReport }[];
  retainedFiles?: CachedFileReport[];
}

export interface PullDraft {
  title: string;
  bullets: string[];
}

export interface BranchApi {
  getBranchTarget(url: string, signal: AbortSignal): Promise<BranchTargetTip>;
  listBranches(
    url: string,
    page: number | string,
    signal: AbortSignal,
  ): Promise<BranchPage>;
  getBranchHead(
    url: string,
    branch: string,
    signal: AbortSignal,
  ): Promise<BranchHead>;
  getBranchComparison(
    url: string,
    branch: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
  ): Promise<BranchComparison>;
  generatePullDraft(
    url: string,
    branch: string,
    revision: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
  ): Promise<PullDraft>;
  reviewBranch(
    url: string,
    branch: string,
    revision: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    options?: Pick<ReviewOptions, "overviewOnly">,
    onProgress?: (event: ReviewProgress) => void,
  ): Promise<BranchReview>;
  reviewBranchFile(
    url: string,
    branch: string,
    revision: string,
    path: string,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    onProgress?: (event: ReviewProgress) => void,
  ): Promise<CachedFileReport>;
}

type RegisterCancel = (cancel: () => void) => void;

export interface DesktopBranchApi {
  getBranchTarget(
    url: string,
    registerCancel: RegisterCancel,
  ): Promise<RepositoryReply<BranchTargetTip>>;
  listBranches(
    url: string,
    page: number | string,
    registerCancel: RegisterCancel,
  ): Promise<RepositoryReply<BranchPage>>;
  getBranchHead(
    url: string,
    branch: string,
    registerCancel: RegisterCancel,
  ): Promise<RepositoryReply<BranchHead>>;
  getBranchComparison(
    url: string,
    branch: string,
    registerCancel: RegisterCancel,
    model?: string,
    length?: ReviewLength,
  ): Promise<RepositoryReply<BranchComparison>>;
  generatePullDraft(
    url: string,
    branch: string,
    revision: string,
    registerCancel: RegisterCancel,
    model?: string,
    length?: ReviewLength,
  ): Promise<RepositoryReply<PullDraft>>;
  reviewBranch(
    url: string,
    branch: string,
    revision: string,
    registerCancel: RegisterCancel,
    model?: string,
    length?: ReviewLength,
    options?: Pick<ReviewOptions, "overviewOnly">,
    onProgress?: (event: ReviewProgress) => void,
  ): Promise<RepositoryReply<BranchReview>>;
  reviewBranchFile(
    url: string,
    branch: string,
    revision: string,
    path: string,
    registerCancel: RegisterCancel,
    model?: string,
    length?: ReviewLength,
    onProgress?: (event: ReviewProgress) => void,
  ): Promise<RepositoryReply<CachedFileReport>>;
}
