import type { PullTitleEvidence } from "../branches/pull-title";
import type {
  CommentDraft,
  CommentTarget,
  RiskAssessment,
} from "../comment-prototype/pull-request";
import type { ReviewPatch } from "../diff/patch";
import type { DescriptionEvidence } from "../review/overview/description";
import type { PullEvidence } from "../review/overview/evidence";
import type { OverviewInput, OverviewNote } from "../review/overview/groups";
import type { Credentials } from "./account";
import type { ReviewChatInput, ReviewChatTurn } from "./chat";
import type { DescriptionAssessment, FileReport, PullReport } from "./reports";
import type {
  ReviewGuidance,
  ReviewLength,
  ReviewModel,
} from "./review-options";

export type PullAssessments = Pick<
  AnalysisEngine,
  | "summariseFile"
  | "summarisePull"
  | "checkDescription"
  | "combineFileSummaries"
  | "combineOverviewGroup"
> & {
  prepareRuntime?(): Promise<void>;
  availableModels?(): Promise<ReviewModel[]>;
};

export interface AnalysisEngine {
  combineOverviewGroup?(
    credentials: Credentials,
    inputs: OverviewInput[],
    signal: AbortSignal,
    model?: string,
    guidance?: ReviewGuidance,
  ): Promise<OverviewNote[]>;
  combineFileSummaries?(
    credentials: Credentials,
    path: string,
    summaries: string[],
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
  ): Promise<{ summary: string; model?: string }>;
  checkDescription?(
    credentials: Credentials,
    evidence: DescriptionEvidence,
    signal: AbortSignal,
    model?: string,
    guidance?: ReviewGuidance,
    drafts?: readonly DescriptionAssessment[],
  ): Promise<DescriptionAssessment>;
  answerReview(
    credentials: Credentials,
    input: ReviewChatInput,
    signal: AbortSignal,
    model?: string,
    onText?: (delta: string) => void,
    guidance?: ReviewGuidance,
  ): Promise<string>;
  titleConversation(
    credentials: Credentials,
    opening: ReviewChatTurn,
    signal: AbortSignal,
    model?: string,
  ): Promise<string>;
  titlePull(
    credentials: Credentials,
    evidence: PullTitleEvidence,
    signal: AbortSignal,
    model?: string,
  ): Promise<string>;
  withPullReview?<T>(
    credentials: Credentials,
    signal: AbortSignal,
    run: (assessments: PullAssessments) => Promise<T>,
    panel?: boolean,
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
    guidance?: ReviewGuidance,
    drafts?: readonly FileReport[],
  ): Promise<FileReport>;
  summarisePull(
    credentials: Credentials,
    evidence: PullEvidence,
    signal: AbortSignal,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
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
