import type { RiskLevel } from "./risk";

export type { RiskLevel } from "./risk";
export type ChangeType = "addition" | "modification" | "deletion";
export interface RiskAssessment {
  level: RiskLevel;
  reasons: string[];
  confidence: number;
}
export interface Change {
  type: ChangeType;
  hunk: string;
}
export interface ChangedFile {
  path: string;
  changes: Change[];
}
export interface PullRequest {
  id: string;
  title: string;
  files: ChangedFile[];
}

// New inline comments only. There is deliberately no thread or reply target.
export interface CommentTarget {
  readonly pullRequestUrl: string;
  readonly commit: string;
  readonly path: string;
  readonly side: "left" | "right";
  readonly line: number;
}

export interface CommentDraft {
  readonly target: CommentTarget;
  readonly body: string;
  readonly severity: "blocking" | "consider";
  readonly confidence: number;
  readonly rationale: string;
}

// The nominal type has no public constructor. Copying fields cannot brand an edit.
declare class ConfirmedSend {
  private readonly humanSend: never;
  readonly action: "send-reviewed-edit";
  readonly sendId: string;
  readonly target: CommentTarget;
  readonly body: string;
}
export type HumanConfirmedComment = ConfirmedSend;

export interface PullRequestProvider {
  getPullRequest(url: string): Promise<PullRequest>;
  postReviewComment(comment: HumanConfirmedComment): Promise<void>;
}
export class GitHubProvider implements PullRequestProvider {
  async getPullRequest(_url: string): Promise<PullRequest> {
    throw new Error("not implemented");
  }
  async postReviewComment(_comment: HumanConfirmedComment): Promise<void> {
    throw new Error("not implemented");
  }
}
export class AzureDevOpsProvider implements PullRequestProvider {
  async getPullRequest(_url: string): Promise<PullRequest> {
    throw new Error("not implemented");
  }
  async postReviewComment(_comment: HumanConfirmedComment): Promise<void> {
    throw new Error("not implemented");
  }
}
