import { randomUUID } from "node:crypto";
import type { CachedFileReport } from "../contracts/reports";
import type { SavedPull } from "./history";
import { retain } from "./retention";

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
