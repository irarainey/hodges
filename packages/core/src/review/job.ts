import type { ReviewCache } from "../cache/review-cache";
import type { ReviewChats } from "../chat/review-chats";
import type { Credentials } from "../contracts/account";
import type { PullAssessments } from "../contracts/analysis-engine";
import type {
  ReviewGuidance,
  ReviewLength,
  ReviewOptions,
  ReviewProgress,
} from "../contracts/review-options";
import type { activityLog } from "../observability/activity-log";
import { recordHandledException } from "../observability/host-diagnostics";
import type { PreparedPulls } from "../pulls/snapshots/prepared-pulls";
import type { RepositoryGrant } from "../repository/address";
import type { ReviewLifetime } from "./lifetime";
import type { Reviewers } from "./models/available";
import { isReviewInterruption, reviewFailureKind } from "./models/retries";
import type { SessionReviewSlots } from "./scheduler";

interface ReviewExecution extends ReviewOptions {
  slots?: SessionReviewSlots;
  prepared?: PreparedPulls;
  progress?: (event: ReviewProgress) => void | Promise<void>;
  metrics?: (counts: Readonly<Record<string, number>>) => void;
  activity?: ReturnType<typeof activityLog>;
}

export interface ReviewRequest {
  grant: RepositoryGrant;
  credentials: Credentials;
  number: number;
  signal: AbortSignal;
  selection?: unknown;
  commit?: unknown;
  cache?: ReviewCache;
  chats?: ReviewChats;
  model?: string;
  length?: ReviewLength;
  guidance?: ReviewGuidance;
  execution?: ReviewExecution;
}

export interface ReviewJob
  extends Omit<ReviewRequest, "commit" | "selection">,
    ReviewLifetime {
  engine: PullAssessments;
  sha?: string;
  resume?: string;
  models: string[];
  reviewers: Reviewers;
  execution: ReviewExecution;
  slots: SessionReviewSlots;
}

// Warm only the job's runtime, never a model session. Don't queue speculative work.
export function warmReviewRuntime({ engine, slots, signal }: ReviewJob) {
  if (!engine.prepareRuntime) return;
  return slots
    .runIfAvailable(signal, engine.prepareRuntime)
    ?.catch((error: unknown) => {
      signal.throwIfAborted();
      if (
        isReviewInterruption(error) ||
        reviewFailureKind(error) === "permanent"
      )
        throw error;
      // A real assessment can start a fresh runtime after a transient failure.
      recordHandledException("model-warmup", error);
    });
}
