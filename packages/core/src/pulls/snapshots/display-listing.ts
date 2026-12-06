import type { CacheScope } from "../../cache/sqlite-store";
import type { PullContext, PullDetails } from "../context";
import { type FileSource, listingStamp, sourceStamp } from "../revision";

const kind = "pr-details-v4";

// GitHub can publish the counts before the paginated views have caught up.
// Refresh a short response, but not one already at GitHub's documented cap.
export function needsListingRetry(ctx: PullContext, details: PullDetails) {
  const short = (
    list: PullDetails["files"] | PullDetails["commits"],
    total: unknown,
    limit: number,
  ) =>
    typeof total === "number" &&
    list.items.length < total &&
    (!list.truncated || list.items.length < limit);
  return (
    ctx.github &&
    (short(details.files, ctx.pr.changed_files, 3000) ||
      short(details.commits, ctx.pr.commits, 250))
  );
}

export function displayListing(
  ctx: PullContext,
  source: FileSource,
  scope: CacheScope | undefined,
  repository: string,
  number: number,
) {
  // Legacy Azure merge tips alone cannot certify the mutable commits listing.
  if (!scope || (!ctx.github && !source.iteration)) return;
  const binding = sourceStamp(ctx, source);
  if (!binding) return;
  const listing = listingStamp(ctx, source);
  const key = String(number);
  const hit = scope.get<{
    binding: string;
    listing?: string;
    details: PullDetails;
  }>(repository, kind, key);
  const reusable =
    hit &&
    !needsListingRetry(ctx, hit.details) &&
    (hit.binding === binding ||
      (hit.listing === listing &&
        !hit.details.files.truncated &&
        !hit.details.commits.truncated));
  return {
    binding,
    details: reusable ? hit.details : undefined,
    save: (details: PullDetails) =>
      scope.set(repository, kind, key, { binding, listing, details }),
  };
}
