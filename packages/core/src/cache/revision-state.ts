import { randomUUID } from "node:crypto";
import type { CachedFileReport } from "../contracts/reports";
import type { SavedPull } from "./history";
import { ReviewSlots, retain } from "./retention";

export interface Entry {
  pull?: SavedPull;
  // Only these reports have been verified for the current revision.
  files: Map<string, { file: CachedFileReport; order: number }>;
  history: Map<string, CachedFileReport>;
  epoch: number;
  wordingEpoch: number;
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
