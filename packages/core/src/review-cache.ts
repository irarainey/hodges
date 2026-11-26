import { createHash } from "node:crypto";
import type {
  CachedFileReport,
  PullReport,
  ReviewedPullDetails,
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

// Owned by one authenticated host session. Replacing an entry also detaches
// in-flight writers for the old revision; only completed assessments are kept.
export class ReviewCache {
  private entries = new Map<
    string,
    { revision: string; models: Map<string | undefined, Entry> }
  >();

  clear() {
    this.entries.clear();
  }

  rating(url: string, number: number, stamp?: string, model?: string) {
    if (!stamp) return;
    const pull = this.entries
      .get(JSON.stringify([url, number]))
      ?.models.get(model)?.pull;
    return pull?.stamp === stamp ? pull.report.level : undefined;
  }

  private entry(
    url: string,
    number: number,
    revision?: string,
    model?: string,
  ) {
    const key = JSON.stringify([url, number]);
    const previous = this.entries.get(key);
    this.entries.delete(key);
    if (!revision) return;
    const pull =
      previous?.revision === revision
        ? previous
        : { revision, models: new Map<string | undefined, Entry>() };
    this.entries.set(key, pull);
    if (this.entries.size > 24) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    const entry: Entry = pull.models.get(model) ?? { files: new Map() };
    pull.models.delete(model);
    pull.models.set(model, entry);
    if (pull.models.size > 4)
      pull.models.delete(pull.models.keys().next().value);
    return entry;
  }

  restore(
    url: string,
    number: number,
    { queueStamp: _stamp, ...details }: PullDetails,
    model?: string,
  ): ReviewedPullDetails {
    const entry = this.entry(url, number, details.revision, model);
    if (!entry) return details;
    const pull =
      entry.pull?.evidence === evidenceKey(details)
        ? entry.pull.report
        : undefined;
    if (!pull) entry.pull = undefined;
    if (!pull && !entry.files.size) return details;
    return { ...details, cached: { pull, files: [...entry.files.values()] } };
  }

  beginPull(url: string, number: number, details: PullDetails, model?: string) {
    const entry = this.entry(url, number, details.revision, model);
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

  fileWriter(url: string, number: number, revision?: string, model?: string) {
    const entry = this.entry(url, number, revision, model);
    return (file: CachedFileReport) => {
      if (!entry) return;
      entry.pull = undefined;
      entry.files.set(file.path, file);
    };
  }
}
