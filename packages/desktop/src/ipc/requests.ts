import type {
  ChatDelta,
  PullOpenPreview,
  ReviewProgress,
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
      progress: ReviewProgress | ChatDelta | PullPage | PullOpenPreview,
    ) => void,
  ) => Promise<unknown>,
) => void;

export function isRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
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
