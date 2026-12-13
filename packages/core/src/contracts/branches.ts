import type { CommitSummary, DetailList, FileSummary } from "../pulls/context";
import type { FileReport, PullReport } from "./reports";

export interface BranchPage {
  defaultBranch: string;
  branches: string[];
  more: boolean;
}

export interface BranchFile extends FileSummary {
  patch?: string;
  partial: boolean;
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
}

export interface BranchReview {
  revision: string;
  overview: PullReport;
  files: { path: string; report: FileReport }[];
}
