import type { CacheScope } from "../../cache/sqlite-store";
import type { Credentials } from "../../contracts/account";
import { AzureReviewPreviews } from "../../diff/azure-review-previews";
import { reviewPatchChars } from "../../diff/preview";
import { recordPullPills } from "../../observability/host-diagnostics";
import type { RepositoryGrant } from "../../repository/address";
import { commitFileCounts } from "../commit-file-counts";
import { isRecord, type PullDetails } from "../context";
import {
  pullAuthorId,
  pullCountedComments,
  pullFeedbackReader,
} from "../feedback";
import {
  confirmHistoryAccess,
  type HistoryAccess,
  withFileCommits,
} from "../file-commits";
import { mergeConflicts, type PullFeedback } from "../list/item";
import { retainPatches } from "./patches";
import {
  loadSnapshot,
  maxSnapshotChars,
  metadataChars,
  type PreparedSnapshot,
  type SnapshotPreview,
} from "./pull";

// A one-use handoff between details and review, never a long-lived diff cache.
export class PreparedPulls {
  constructor(private readonly cache?: CacheScope) {}
  readonly azurePreviews = new AzureReviewPreviews();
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
    this.azurePreviews.clear();
    this.clearTicket();
  }
  private clearTicket() {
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
    onPreview?: SnapshotPreview,
    canRestoreHistory: HistoryAccess = confirmHistoryAccess,
  ): Promise<{
    details: PullDetails;
    feedback: PullFeedback;
    snapshot?: string;
  }> {
    this.clearTicket();
    const generation = this.generation;
    const source = { reads: 0, readMs: 0 };
    const { details, entries, ctx, displayOnly } = await loadSnapshot(
      grant,
      credentials,
      number,
      signal,
      reviewPatchChars,
      undefined,
      source,
      this.cache,
      onPreview,
    );
    signal.throwIfAborted();
    const [listed, feedback] = await Promise.all([
      withFileCommits(
        ctx,
        details,
        grant.url,
        number,
        signal,
        this.cache,
        canRestoreHistory,
      ),
      pullFeedbackReader(ctx, ctx.root, signal)(
        number,
        pullCountedComments(ctx.pr, ctx),
        pullAuthorId(ctx.pr, ctx.github, ctx.gitlab),
      ),
    ]);
    signal.throwIfAborted();
    const draft = ctx.pr[ctx.github || ctx.gitlab ? "draft" : "isDraft"];
    recordPullPills({
      ...feedback,
      filesWithCommit: listed.files.items.filter((file) => file.lastCommit)
        .length,
      changedFiles: {
        count: details.files.items.length,
        truncated: details.files.truncated,
      },
      draft: typeof draft === "boolean" ? draft : undefined,
      hasConflicts: mergeConflicts(ctx.pr, ctx.github, ctx.gitlab),
    });
    const counts =
      this.cache &&
      (await commitFileCounts(this.cache, grant.url, number, ctx.root).restore(
        listed,
        (head) => canRestoreHistory(ctx, head),
        signal,
      ));
    const display = {
      details: counts ? { ...listed, commitFileCounts: counts } : listed,
      feedback,
    };
    if (displayOnly || ctx.gitlab || generation !== this.generation)
      return display;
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
      data: { details, entries, deferred, root: ctx.root.href, ...source },
    };
    this.expiry = setTimeout(() => this.clearTicket(), 30_000);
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
    this.clearTicket();
    if (entry.expires > Date.now()) return entry.data;
  }
}
