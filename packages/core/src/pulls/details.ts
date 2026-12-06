import type { CacheScope } from "../cache/sqlite-store";
import type { Credentials } from "../contracts/account";
import type { RepositoryGrant } from "../repository/address";
import { invalid, pullContext } from "./context";
import type { QueueRating } from "./list/item";
import { readQueueItem } from "./list/read-page";

export { reviewPatchChars } from "../diff/preview";

export async function readOpenPull(
  grant: RepositoryGrant,
  credentials: Credentials,
  number: number,
  signal: AbortSignal,
  rating: QueueRating,
  cache?: CacheScope,
) {
  const ctx = await pullContext(grant, credentials, number, signal);
  const { pr, github, gitlab } = ctx;
  signal.throwIfAborted();
  if (gitlab) {
    if (pr.state === "closed" || pr.state === "merged" || pr.state === "locked")
      return null;
    if (pr.state !== "opened") return invalid("pull.state");
  } else {
    const state = github ? pr.state : pr.status;
    if (
      github
        ? state === "closed"
        : state === "completed" || state === "abandoned"
    )
      return null;
    if (state !== (github ? "open" : "active")) return invalid("pull.state");
  }
  return readQueueItem(
    pr,
    ctx.root,
    ctx,
    signal,
    rating,
    cache && {
      scope: cache,
      repository: grant.url,
      kind: "queue-comparison-v1",
      key: String(number),
    },
  );
}

export {
  PendingRepositoryConnections,
  RepositoryLifetimes,
} from "../repository/lifetimes";
export { fileLookup, selectedFile } from "./changed-files";
export {
  type FileSummary,
  type PullDetails,
  pullContext,
} from "./context";
export {
  descriptionKey,
  fileSource,
  verifyDescriptionSource,
} from "./revision";
export { readCommitFiles, readCommitSnapshot } from "./snapshots/commit";
export { PreparedPulls } from "./snapshots/prepared-pulls";
export { readPullDetails, readPullSnapshot } from "./snapshots/pull";
