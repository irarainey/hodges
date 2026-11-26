import { createHash } from "node:crypto";
import type {
  CachedFileReport,
  PullReport,
  ReviewedPullDetails,
} from "./contracts";
import type { PullDetails } from "./pull-details";
import { reviewEvidence } from "./pull-report";

interface Entry {
  revision: string;
  pull?: { evidence: string; report: PullReport };
  files: Map<string, CachedFileReport>;
}

function evidenceKey(details: PullDetails) {
  return createHash("sha256")
    .update(JSON.stringify(reviewEvidence(details)))
    .digest("hex");
}

// Owned by one authenticated host session. Replacing an entry also detaches
// in-flight writers for the old revision; only completed assessments are kept.
export class ReviewCache {
  private entries = new Map<string, Entry>();

  clear() {
    this.entries.clear();
  }

  private entry(url: string, number: number, revision?: string) {
    const key = JSON.stringify([url, number]);
    const previous = this.entries.get(key);
    this.entries.delete(key);
    if (!revision) return;
    const entry: Entry =
      previous?.revision === revision
        ? previous
        : { revision, files: new Map() };
    this.entries.set(key, entry);
    if (this.entries.size > 24) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    return entry;
  }

  restore(
    url: string,
    number: number,
    details: PullDetails,
  ): ReviewedPullDetails {
    const entry = this.entry(url, number, details.revision);
    if (!entry) return details;
    const pull =
      entry.pull?.evidence === evidenceKey(details)
        ? entry.pull.report
        : undefined;
    if (!pull && !entry.files.size) return details;
    return { ...details, cached: { pull, files: [...entry.files.values()] } };
  }

  pullWriter(url: string, number: number, details: PullDetails) {
    const entry = this.entry(url, number, details.revision);
    const evidence = evidenceKey(details);
    return (report: PullReport) => {
      if (entry) entry.pull = { evidence, report };
    };
  }

  fileWriter(url: string, number: number, revision?: string) {
    const entry = this.entry(url, number, revision);
    return (file: CachedFileReport) => entry?.files.set(file.path, file);
  }
}
