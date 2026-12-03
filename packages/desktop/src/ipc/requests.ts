import type { ChatDelta, ReviewProgress } from "@workspace/core/contracts";
import type { InvokeChannel } from "./channels";

type RequestHandle = { id: string; controller: AbortController };
export interface DesktopRequests {
  connectionTest?: RequestHandle;
  activeReviews: Map<string, AbortController>;
  chatReads?: AbortController;
  preview?: RequestHandle;
  descriptionImages?: Map<string, AbortController>;
}

export type RegisterRepositoryHandler = (
  channel: InvokeChannel,
  errorMessage: string,
  fn: (
    input: unknown,
    sendProgress: (id: string, progress: ReviewProgress | ChatDelta) => void,
  ) => Promise<unknown>,
) => void;

export function isRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
}
