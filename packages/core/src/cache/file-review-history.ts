import type { CachedFileReport, FileReport } from "../contracts/reports";
import {
  collectingReviewMetrics,
  recordFileCacheMiss,
  recordReviewMetric,
} from "../observability/review-metrics";
import type { Pull } from "./revision-state";
import type { CacheScope } from "./sqlite-store";

function memoryProfiles(pull: Pull, reviewProfile: string) {
  const paths = new Map<string, boolean>();
  for (const [profile, entry] of pull.profiles)
    for (const { path } of entry.history.values())
      paths.set(path, profile === reviewProfile || paths.get(path) === true);
  return paths;
}

export function fileReviewHistory(
  store: CacheScope | undefined,
  pull: Pull,
  number: number,
  fileProfile: string,
  reviewProfile: string,
) {
  const kind = JSON.stringify(["review-history", number, fileProfile]);
  // Older caches keyed file reviews by the entire review prompt. Reuse those
  // only on an exact legacy match; never assume an unknown file prompt matches.
  const legacy = JSON.stringify(["review-history", number, reviewProfile]);
  let profiles: Map<string, boolean> | undefined;
  return {
    kind,
    get(fingerprint: string) {
      return (
        store?.get<CachedFileReport>(pull.url, kind, fingerprint) ??
        store?.get<CachedFileReport>(pull.url, legacy, fingerprint)
      );
    },
    missReason(path: string) {
      profiles ??= store
        ? store.fileHistoryProfiles(pull.url, number, kind, legacy)
        : memoryProfiles(pull, reviewProfile);
      const match = profiles.get(path);
      return match === undefined
        ? "fileCacheNoHistory"
        : match
          ? "fileCacheEvidenceChanged"
          : "fileCacheOtherProfile";
    },
  };
}

export function reusableHistory(
  path: string,
  context: FileReport["context"],
  current: CachedFileReport | undefined,
  hit: CachedFileReport | undefined,
  fresh: boolean,
  reason?: ReturnType<typeof fileReviewHistory>["missReason"],
) {
  if (
    hit &&
    hit.path === path &&
    !hit.report.findingCheck &&
    hit.report.context === context
  )
    return hit;
  recordFileCacheMiss(!!current || hit?.path === path, fresh);
  if (!fresh && collectingReviewMetrics()) {
    const metric =
      hit?.path === path &&
      hit.report.context === context &&
      hit.report.findingCheck
        ? "fileCacheCheckRequired"
        : current || hit?.path === path
          ? "fileCacheEvidenceChanged"
          : reason?.(path);
    if (metric) recordReviewMetric(metric);
  }
}
