import { retain } from "../cache/retention";
import type { PullContext } from "../pulls/context";
import type { ProviderFile } from "../pulls/snapshots/patches";
import { isGitObjectId } from "../repository/object-id";
import { itemUrl, sides } from "./file-contents";
import type { ReviewPatch, Selection } from "./patch";

type Evidence = ReviewPatch & { revision?: string; completePatch?: string };

export async function azureSidesReadable(
  ctx: PullContext,
  file: ProviderFile["file"],
  before: unknown,
  after: unknown,
  signal: AbortSignal,
) {
  const allowed = await Promise.all(
    sides(file, before, after).map(async (side) => {
      if (!side) return true;
      const { data } = await ctx.get(
        itemUrl(ctx.root, side.path, side.version, false),
      );
      return (
        !!data &&
        typeof data === "object" &&
        "objectId" in data &&
        isGitObjectId(data.objectId)
      );
    }),
  );
  signal.throwIfAborted();
  return allowed.every(Boolean);
}

// Host-only, one-use evidence. The source stamp binds the provider repository,
// PR and revision. Never promote a persisted display excerpt into a review.
export class AzureReviewPreviews {
  private readonly recent = new Map<
    string,
    {
      before: unknown;
      after: unknown;
      change: Evidence;
      expires: number;
    }
  >();
  private timer?: ReturnType<typeof setTimeout>;
  clear() {
    clearTimeout(this.timer);
    this.recent.clear();
  }
  remember(stamp: string, entry: ProviderFile, change: Evidence) {
    const { extra: _extra, displayComplete: _display, ...evidence } = change;
    if (Buffer.byteLength(evidence.completePatch ?? evidence.patch) > 1_000_000)
      return;
    retain(
      this.recent,
      JSON.stringify([stamp, change.path]),
      {
        before: entry.before,
        after: entry.after,
        change: evidence,
        expires: Date.now() + 60_000,
      },
      4,
    );
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.clear(), 60_000);
    this.timer.unref();
  }
  async take(
    { ctx, stamp, entry }: Selection,
    fingerprint: string,
    signal: AbortSignal,
  ) {
    if (ctx.github || ctx.gitlab || !stamp) return;
    const key = JSON.stringify([stamp, entry.file.path]);
    const hit = this.recent.get(key);
    if (!hit) return;
    this.recent.delete(key);
    if (
      hit.expires <= Date.now() ||
      hit.before !== entry.before ||
      hit.after !== entry.after ||
      hit.change.fingerprint !== fingerprint ||
      hit.change.status !== entry.file.status ||
      hit.change.previousPath !== entry.file.previousPath
    )
      return;
    if (
      await azureSidesReadable(
        ctx,
        entry.file,
        entry.before,
        entry.after,
        signal,
      )
    )
      return hit.change;
  }
}
