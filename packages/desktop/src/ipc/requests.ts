import {
  type ChatDelta,
  type PullOpenUpdate,
  type ReviewProgress,
  reviewConcurrency,
} from "@workspace/core/contracts";
import { type PullPage, RepositoryError } from "@workspace/core/repositories";
import type { InvokeChannel } from "./channels";

type RequestHandle = { id: string; controller: AbortController };
export interface DesktopRequests {
  connectionTest?: RequestHandle;
  activeReviews: Map<string, AbortController>;
  chatReads?: AbortController;
  preview?: RequestHandle;
  displayReads?: Map<string, AbortController>;
}

export type RegisterRepositoryHandler = (
  channel: InvokeChannel,
  errorMessage: string,
  fn: (
    input: unknown,
    sendProgress: (
      id: string,
      progress: ReviewProgress | ChatDelta | PullPage | PullOpenUpdate,
    ) => void,
  ) => Promise<unknown>,
) => void;

export function isRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
}

export function reviewBusy(requests: DesktopRequests) {
  return (
    requests.connectionTest || requests.activeReviews.size >= reviewConcurrency
  );
}

export async function withActiveReview<T>(
  requests: DesktopRequests,
  id: unknown,
  run: (signal: AbortSignal) => Promise<T>,
) {
  if (!isRequestId(id)) throw new RepositoryError("Invalid review request.");
  if (reviewBusy(requests) || requests.activeReviews.has(id))
    throw new RepositoryError(
      "The review cannot start while the model is busy. Try again shortly.",
    );
  const controller = new AbortController();
  requests.activeReviews.set(id, controller);
  try {
    return await run(controller.signal);
  } finally {
    requests.activeReviews.delete(id);
  }
}

export async function withDisplayRead<T>(
  requests: DesktopRequests,
  id: unknown,
  run: (signal: AbortSignal) => Promise<T>,
) {
  requests.displayReads ??= new Map();
  const reads = requests.displayReads;
  if (!isRequestId(id))
    throw new RepositoryError("Invalid repository display request.");
  if (reads.has(id))
    throw new RepositoryError("Duplicate repository display request.");
  const controller = new AbortController();
  reads.set(id, controller);
  try {
    const result = await run(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    controller.signal.throwIfAborted();
    throw error;
  } finally {
    reads.delete(id);
  }
}
