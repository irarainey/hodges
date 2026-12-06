import { randomUUID } from "node:crypto";
import type { CachedFileReport } from "../contracts/reports";
import type { PullDetails } from "../pulls/context";
import { sameComparison, stampAtRevision } from "../pulls/list/review-stamp";
import { descriptionKey } from "../pulls/revision";
import { RepositoryError } from "../repository/errors";
import type { SavedPull } from "./history";
import { matchesLegacyFiles, pullEvidenceKeys } from "./pull-evidence";
import { ReviewSlots, retain } from "./retention";

export interface Entry {
  pull?: SavedPull;
  // Only these reports have been verified for the current revision.
  files: Map<string, { file: CachedFileReport; order: number }>;
  history: Map<string, CachedFileReport>;
  epoch: number;
  wordingEpoch: number;
  listWordingHint?: string;
  evictedOrder: number;
}

export interface StoredHead {
  revision: { id: string };
  evidence?: string;
  fileList?: string;
  descriptionKey?: string;
  stamp?: string;
  fileGeneration: string;
  pullGeneration: string;
}

export interface Pull extends StoredHead {
  url: string;
  profiles: Map<string, Entry>;
}

export class PullSlots extends ReviewSlots<Pull> {
  profile(key: string, pull: Pull, profile: string, entry: Entry) {
    retain(pull.profiles, profile, entry, this.running(key) ? Infinity : 4);
  }
  finished(key: string) {
    const profiles = this.get(key)?.profiles;
    if (profiles)
      for (const profile of profiles.keys()) {
        if (profiles.size <= 4) break;
        profiles.delete(profile);
      }
    this.trim();
  }
}

export function remember(entry: Entry, file: CachedFileReport, order: number) {
  const evicted = retain(entry.files, file.path, { file, order }, 128);
  if (evicted) entry.evictedOrder = Math.max(entry.evictedOrder, evicted.order);
  retain(entry.history, file.fingerprint, file, 128);
}

export function invalidate(pull: Pull, revision?: string) {
  pull.pullGeneration = randomUUID();
  if (revision !== undefined) {
    pull.revision = { id: revision };
    pull.fileGeneration = randomUUID();
  }

  for (const entry of pull.profiles.values()) {
    entry.pull = undefined;
    entry.epoch++;
    if (revision !== undefined) {
      entry.files.clear();
      entry.evictedOrder = 0;
    }
  }
}

function comparisonInputs(url: string, details: PullDetails) {
  return pullEvidenceKeys({
    ...details,
    queueStamp: stampAtRevision(url, details.revision, details.queueStamp),
  });
}

// Capture values, not the mutable slot: another read or review can advance
// the same slot while provider reads or model warmup are in flight.
export function guardReviewRead(url: string, load: () => Pull | undefined) {
  const start = load();
  const generation = start?.pullGeneration,
    evidence = start?.evidence;
  return (source: Pick<PullDetails, "revision"> | PullDetails) => {
    const now = load();
    if (generation === now?.pullGeneration && evidence === now?.evidence)
      return;
    // A standalone file writer only binds its revision. An overview or open
    // also replaces the evidence for that revision, including the wording.
    if (
      now &&
      now.revision.id === source.revision &&
      (!("files" in source) ||
        !now.evidence ||
        now.evidence === comparisonInputs(url, source).evidence)
    )
      return;
    throw new RepositoryError(
      "The PR changed during this read. Refresh and try again.",
    );
  };
}

export function updateEvidence(pull: Pull, details: PullDetails) {
  const verified = (stamp?: string) =>
    stampAtRevision(pull.url, pull.revision.id, stamp);
  const { evidence, fileList } = comparisonInputs(pull.url, details);
  const key = descriptionKey(details);
  if (
    pull.evidence === evidence &&
    pull.fileList === fileList &&
    pull.stamp === details.queueStamp &&
    pull.descriptionKey === key
  )
    return false;
  if (pull.evidence !== evidence) {
    if (
      sameComparison(verified(pull.stamp), verified(details.queueStamp)) &&
      (pull.fileList === fileList ||
        (!pull.fileList &&
          matchesLegacyFiles(details, pull.stamp, pull.evidence)))
    ) {
      // Only synthesis depends on changes to the wording alone.
      for (const entry of pull.profiles.values()) entry.wordingEpoch++;
    } else invalidate(pull);
  }
  pull.fileList = fileList;
  pull.descriptionKey = key;
  pull.evidence = evidence;
  pull.stamp = details.queueStamp;
  return true;
}
