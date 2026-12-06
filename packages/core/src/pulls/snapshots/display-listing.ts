import type { CacheScope } from "../../cache/sqlite-store";
import { type PullContext, type PullDetails, sameListedFile } from "../context";
import { hasDuplicatePaths } from "../github-files";
import { type FileSource, listingStamp, sourceStamp } from "../revision";

const kind = "pr-details-v4";

export function sameFileListing(
  a: PullDetails["files"],
  b: PullDetails["files"],
) {
  return (
    a.truncated === b.truncated &&
    a.items.length === b.items.length &&
    a.items.every((file, i) => sameListedFile(file, b.items[i]))
  );
}

// Counts and paginated views can catch up at different times. A provider cap
// explains a short, truncated list, never a list longer than the live count.
export function needsListingRetry(ctx: PullContext, details: PullDetails) {
  const mismatched = (
    list: PullDetails["files"] | PullDetails["commits"],
    total: unknown,
    limit: number,
  ) =>
    typeof total === "number" &&
    (list.items.length >= total
      ? list.items.length > total || list.truncated
      : !list.truncated || list.items.length < limit);
  return (
    ctx.github &&
    (mismatched(details.files, ctx.pr.changed_files, 3000) ||
      mismatched(details.commits, ctx.pr.commits, 250) ||
      hasDuplicatePaths(details.files.items))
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
