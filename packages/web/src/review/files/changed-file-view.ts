import type { FileChange } from "@workspace/core/file-change";
import type { DisplayChange } from "../../diff/display-change";
import type { createFileReviews } from "./file-reviews";

type PullFileReviews = ReturnType<typeof createFileReviews>;
export type ChangedFileReviews = Pick<
  PullFileReviews,
  "cancel" | "stateFor" | "visibleFile"
> & { review(path: string, displayed?: FileChange): void } & Partial<
    Pick<PullFileReviews, "discussionId" | "currentChatId">
  > &
  (
    | Pick<PullFileReviews, "preview" | "displayed">
    | { previews: ReadonlyMap<string, DisplayChange> }
  );
