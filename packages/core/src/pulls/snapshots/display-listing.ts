import type { CacheScope } from "../../cache/sqlite-store";
import type { PullContext, PullDetails } from "../context";
import { type FileSource, listingStamp, sourceStamp } from "../revision";

const kind = "pr-details-v4";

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
