import type { FileSelection } from "../diff/patch";
import type { PullEvidence } from "../review/overview/evidence";
import { maxFindingChars } from "../review/reports/file-findings";
import type { CachedFileReport, FileReport, PullReport } from "./reports";

export interface ReviewModel {
  id: string;
  name: string;
  provider?: string;
}

export const defaultReviewConcurrency = 8;

export const reviewConcurrency = 12;

export const reviewLengths = ["short", "medium", "long"] as const;

export type ReviewLength = (typeof reviewLengths)[number];

export interface ReviewGuidance {
  general?: string;
  repository?: string;
}

export const defaultReviewLength: ReviewLength = "medium";

const reviewBudgets = {
  file: { short: [175, 1400], medium: [275, 1750], long: [475, 2800] },
  commit: { short: [250, 1500], medium: [350, 1800], long: [550, 2800] },
  "whole PR": { short: [390, 2340], medium: [585, 2990], long: [975, 4940] },
} as const;

const maxOverviewWords = { short: 650, medium: 1000, long: 1500 };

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
    if (scope === "whole PR") {
      // Diminishing returns: a broad migration deserves room for context,
      // not a paragraph for every file. Count evidence before grouping it.
      const size =
        Math.max(0, reviewed - 1) / 8 +
        Math.max(0, reviewedChangedLines - 50) / 300;
      const grace = Math.min(1, Math.log2(1 + size) / 6);
      scale += grace * (maxOverviewWords[length] / baseWords - 1);
    } else if (reviewed >= 25 || reviewedChangedLines >= 600) scale = 2;
    else if (reviewed >= 8 || reviewedChangedLines >= 150) scale = 1.5;
  }
  const words = Math.round(baseWords * scale);
  return {
    scope,
    length,
    summary: { max: words, chars: words * 12 },
    reasonChars: overall ? 160 : maxFindingChars,
    maxOutputTokens: Math.round(baseTokens * scale),
  };
}

export type ReviewBudget = ReturnType<typeof reviewBudget>;

export type BatchProgress = { completed: number; total: number };

export type ReviewProgress = { revision?: string } & (
  | { kind: "model-calls"; running: number; queued: number }
  | { kind: "files-listed"; total: number }
  | {
      kind: "file-start";
      path: string;
      chunk?: BatchProgress;
    }
  | { kind: "file-unavailable"; path: string; reason?: string }
  | { kind: "file-error"; path: string; message: string }
  | { kind: "file-done"; file: CachedFileReport; reused?: true }
  | {
      kind: "synthesis";
      descriptionCheck?: PullReport["descriptionCheck"];
      groups?: BatchProgress;
      writing?: true;
    }
  | {
      kind: "checking-description";
      key: string;
    }
);

export interface ReviewOptions {
  fresh?: boolean;
  overviewOnly?: true;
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

export type ReviewResult =
  | (FileReport & { overviewCurrent?: true })
  | PullReviewResult;
