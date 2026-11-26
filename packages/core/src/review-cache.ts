import { createHash } from "node:crypto";
import {
  type CachedFileReport,
  defaultReviewLength,
  type PullReport,
  type ReviewedPullDetails,
  type ReviewLength,
} from "./contracts";
import type { PullDetails } from "./pull-details";
import { reviewMetadata } from "./pull-report";
import { RepositoryError } from "./repositories";

interface Entry {
  pull?: { evidence: string; stamp?: string; report: PullReport };
  files: Map<string, CachedFileReport>;
}

function evidenceKey(details: PullDetails) {
  return createHash("sha256")
    .update(JSON.stringify([reviewMetadata(details), details.files]))
    .digest("hex");
}

function profileKey(
  model?: string,
  length: ReviewLength = defaultReviewLength,
) {
  return JSON.stringify([model, length]);
}

// Owned by one authenticated host session. Replacing an entry also detaches
// in-flight writers for the old revision; only completed assessments are kept.
export class ReviewCache {
  private entries = new Map<
    string,
    { revision: string; profiles: Map<string, Entry> }
  >();

  clear() {
    this.entries.clear();
  }

  rating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
  ) {
    if (!stamp) return;
    const pull = this.entries
      .get(JSON.stringify([url, number]))
      ?.profiles.get(profileKey(model, length))?.pull;
    return pull?.stamp === stamp ? pull.report.level : undefined;
  }

  private entry(
    url: string,
    number: number,
    revision?: string,
    model?: string,
    length?: ReviewLength,
  ) {
    const key = JSON.stringify([url, number]);
    const previous = this.entries.get(key);
    this.entries.delete(key);
    if (!revision) return;
    const pull =
      previous?.revision === revision
        ? previous
        : { revision, profiles: new Map<string, Entry>() };
    this.entries.set(key, pull);
    if (this.entries.size > 24) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const profile = profileKey(model, length);
    const entry: Entry = pull.profiles.get(profile) ?? { files: new Map() };
    pull.profiles.delete(profile);
    pull.profiles.set(profile, entry);
    if (pull.profiles.size > 4) {
      const oldest = pull.profiles.keys().next().value;
      if (oldest !== undefined) pull.profiles.delete(oldest);
    }
    return entry;
  }

  restore(
    url: string,
    number: number,
    { queueStamp: _stamp, ...details }: PullDetails,
    model?: string,
    length?: ReviewLength,
  ): ReviewedPullDetails {
    const entry = this.entry(url, number, details.revision, model, length);
    if (!entry) return details;
    const pull =
      entry.pull?.evidence === evidenceKey(details)
        ? entry.pull.report
        : undefined;
    if (!pull) entry.pull = undefined;
    if (!pull && !entry.files.size) return details;
    return { ...details, cached: { pull, files: [...entry.files.values()] } };
  }

  beginPull(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
  ) {
    const entry = this.entry(url, number, details.revision, model, length);
    const evidence = evidenceKey(details);
    const files = new Map(entry?.files);
    return {
      files,
      saveFile(file: CachedFileReport) {
        files.set(file.path, file);
        if (entry) {
          entry.pull = undefined;
          entry.files.set(file.path, file);
        }
      },
      savePull(report: PullReport) {
        if (!entry) return;
        for (const [path, file] of entry.files) {
          if (files.get(path) !== file)
            throw new RepositoryError(
              "A file review changed during synthesis. Regenerate the PR review.",
            );
        }
        entry.pull = { evidence, stamp: details.queueStamp, report };
      },
    };
  }

  fileWriter(
    url: string,
    number: number,
    revision?: string,
    model?: string,
    length?: ReviewLength,
  ) {
    const entry = this.entry(url, number, revision, model, length);
    return (file: CachedFileReport) => {
      if (!entry) return;
      entry.pull = undefined;
      entry.files.set(file.path, file);
    };
  }
}
