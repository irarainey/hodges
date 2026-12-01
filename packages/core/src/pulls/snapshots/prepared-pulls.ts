import type { CacheScope } from "../../cache/sqlite-store";
import type { Credentials } from "../../contracts/account";
import { reviewPatchChars } from "../../diff/preview";
import type { RepositoryGrant } from "../../repository/address";
import { isRecord, type PullDetails } from "../context";
import {
  azureApprovers,
  githubCountedComments,
  pullFeedbackReader,
} from "../feedback";
import type { PullFeedback } from "../list/item";
import { retainPatches } from "./patches";
import {
  loadSnapshot,
  maxSnapshotChars,
  metadataChars,
  type PreparedSnapshot,
} from "./pull";

// A one-use handoff between details and review, never a long-lived diff cache.
export class PreparedPulls {
  constructor(private readonly cache?: CacheScope) {}
  private generation = 0;
  private pending?: {
    id: string;
    url: string;
    number: number;
    expires: number;
    data: PreparedSnapshot;
  };
  private expiry?: ReturnType<typeof setTimeout>;
  clear() {
    this.generation++;
    clearTimeout(this.expiry);
    this.expiry = undefined;
    this.pending = undefined;
  }
  async open(
    grant: RepositoryGrant,
    credentials: Credentials,
    number: number,
    signal: AbortSignal,
  ): Promise<{
    details: PullDetails;
    feedback: PullFeedback;
    snapshot?: string;
  }> {
    this.clear();
    const generation = this.generation;
    let reads = 0;
    const { details, entries, ctx, displayOnly } = await loadSnapshot(
      grant,
      credentials,
      number,
      signal,
      reviewPatchChars,
      undefined,
      () => {
        reads++;
      },
      this.cache,
    );
    signal.throwIfAborted();
    const feedback = await pullFeedbackReader(ctx, ctx.root, signal)(
      number,
      azureApprovers(ctx.pr),
      githubCountedComments(ctx.pr),
    );
    signal.throwIfAborted();
    const display = { details, feedback };
    if (displayOnly || generation !== this.generation) return display;
    const remaining = maxSnapshotChars - metadataChars(details);
    const base = ctx.github ? ctx.pr.base : ctx.pr.lastMergeTargetCommit;
    if (
      !details.queueStamp ||
      !isRecord(base) ||
      typeof base[ctx.github ? "sha" : "commitId"] !== "string" ||
      remaining < 0
    )
      return display;
    const deferred = retainPatches(entries, remaining);
    const id = crypto.randomUUID();
    this.pending = {
      id,
      url: grant.url,
      number,
      expires: Date.now() + 30_000,
      data: { details, entries, deferred, root: ctx.root.href, reads },
    };
    this.expiry = setTimeout(() => this.clear(), 30_000);
    this.expiry.unref();
    return { ...display, snapshot: id };
  }
  take(url: string, number: number, id: unknown) {
    const entry = this.pending;
    if (
      !entry ||
      entry.id !== id ||
      entry.url !== url ||
      entry.number !== number
    )
      return;
    this.clear();
    if (entry.expires > Date.now()) return entry.data;
  }
}
