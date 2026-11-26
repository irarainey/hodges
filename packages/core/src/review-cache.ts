import { createHash } from "node:crypto";
import {
  type CachedFileReport,
  defaultReviewLength,
  type PullReport,
  type ReviewedPullDetails,
  type ReviewLength,
  reviewBudget,
  reviewLengths,
} from "./contracts";
import { reviewCorrection, reviewPrompt } from "./prompts";
import type { PullDetails } from "./pull-details";
import { reviewMetadata } from "./pull-report";
import type { GroupReportCache } from "./pull-synthesis";
import { RepositoryError } from "./repositories";

interface Entry {
  pull?: { stamp?: string; report: PullReport };
  // Only these reports have been verified for the current revision.
  files: Map<string, { file: CachedFileReport; order: number }>;
  history: Map<string, CachedFileReport>;
  groups: Map<string, PullReport>;
  epoch: number;
  evictedOrder: number;
}

interface Pull {
  url: string;
  revision: { id: string };
  evidence?: string;
  stamp?: string;
  profiles: Map<string, Entry>;
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

const promptVersions = new Map(
  reviewLengths.map((length) => [
    length,
    digest([
      reviewPrompt("get_file_diff", reviewBudget("file", length)),
      reviewPrompt("get_pr_evidence", reviewBudget("group", length)),
      reviewPrompt("get_pr_evidence", reviewBudget("whole PR", length)),
      reviewCorrection("{{problem}}"),
    ]),
  ]),
);

function profileKey(
  model?: string,
  length: ReviewLength = defaultReviewLength,
) {
  return JSON.stringify([model, length, promptVersions.get(length)]);
}

function retain<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size <= limit) return;
  const oldest = map.entries().next().value;
  if (!oldest) return;
  map.delete(oldest[0]);
  return oldest[1];
}

function remember(entry: Entry, file: CachedFileReport, order: number) {
  const evicted = retain(entry.files, file.path, { file, order }, 128);
  if (evicted) entry.evictedOrder = Math.max(entry.evictedOrder, evicted.order);
  retain(entry.history, file.fingerprint, file, 128);
  entry.pull = undefined;
  entry.epoch++;
}

function invalidate(pull: Pull, revision?: string) {
  if (revision !== undefined) pull.revision = { id: revision };
  for (const entry of pull.profiles.values()) {
    entry.pull = undefined;
    entry.epoch++;
    if (revision !== undefined) {
      entry.files.clear();
      entry.evictedOrder = 0;
    }
  }
}

// Owned by one authenticated host session. History contains only completed
// assessments, never raw patches; an exact fingerprint is required to promote one.
export class ReviewCache {
  private entries = new Map<string, Pull>();
  private order = 0;

  clear() {
    this.entries.clear();
  }

  forget(url: string) {
    for (const [key, pull] of this.entries)
      if (pull.url === url) this.entries.delete(key);
  }

  rating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
  ) {
    if (!stamp) return;
    const pull = this.entries.get(JSON.stringify([url, number]));
    if (!pull) return;
    if (pull.stamp !== undefined && pull.stamp !== stamp) {
      // The queue stamp is opaque: a mismatch could also mean a new head.
      invalidate(pull, pull.revision.id);
      pull.evidence = undefined;
    }
    pull.stamp = stamp;
    const result = pull.profiles.get(profileKey(model, length))?.pull;
    return result?.stamp === stamp ? result.report.level : undefined;
  }

  private entry(
    url: string,
    number: number,
    revision?: string,
    model?: string,
    length?: ReviewLength,
    details?: PullDetails,
  ) {
    const key = JSON.stringify([url, number]);
    if (!revision) {
      this.entries.delete(key);
      return;
    }
    const pull: Pull = this.entries.get(key) ?? {
      url,
      revision: { id: revision },
      profiles: new Map(),
    };
    if (pull.revision.id !== revision) {
      invalidate(pull, revision);
      pull.evidence = undefined;
      pull.stamp = undefined;
    }
    retain(this.entries, key, pull, 24);
    if (details) {
      const evidence = digest([
        reviewMetadata(details),
        details.files,
        details.queueStamp,
      ]);
      if (pull.evidence !== evidence) invalidate(pull);
      pull.evidence = evidence;
      pull.stamp = details.queueStamp;
    }
    const profile = profileKey(model, length);
    const entry: Entry = pull.profiles.get(profile) ?? {
      files: new Map(),
      history: new Map(),
      groups: new Map(),
      epoch: 0,
      evictedOrder: 0,
    };
    retain(pull.profiles, profile, entry, 4);
    const head = pull.revision;
    return {
      entry,
      active: () =>
        this.entries.get(key) === pull &&
        pull.revision === head &&
        pull.profiles.get(profile) === entry,
    };
  }

  restore(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
  ): ReviewedPullDetails {
    const slot = this.entry(
      url,
      number,
      details.revision,
      model,
      length,
      details,
    );
    const { queueStamp: _stamp, ...result } = details;
    if (!slot) return result;
    const { pull, files } = slot.entry;
    if (!pull && !files.size) return result;
    return {
      ...result,
      cached: {
        pull: pull?.report,
        files: [...files.values()].map(({ file }) => file),
      },
    };
  }

  beginPull(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
  ) {
    const slot = this.entry(
      url,
      number,
      details.revision,
      model,
      length,
      details,
    );
    const entry = slot?.entry;
    // Keep the bounded warm candidates for this run: early cold misses in a
    // large PR must not evict later hits before their evidence can be checked.
    const candidates = new Map(entry?.history);
    const warmGroups = new Map(entry?.groups);
    const files = new Map(
      Array.from(
        entry?.files ?? [],
        ([path, { file }]) => [path, file] as const,
      ),
    );
    let epoch = entry?.epoch;
    const order = ++this.order;
    const assertCurrent = () => {
      if (slot && (!slot.active() || entry?.epoch !== epoch))
        throw new RepositoryError(
          "The PR or a file review changed during synthesis. Regenerate the PR review.",
        );
    };
    const saveFile = (file: CachedFileReport) => {
      assertCurrent();
      files.set(file.path, file);
      if (!entry) return;
      remember(entry, file, order);
      epoch = entry.epoch;
    };
    const groups: GroupReportCache | undefined = entry && {
      get(key) {
        assertCurrent();
        const hit = entry.groups.get(key) ?? warmGroups.get(key);
        if (hit) retain(entry.groups, key, hit, 32);
        return hit;
      },
      set(key, report) {
        assertCurrent();
        retain(entry.groups, key, report, 32);
      },
    };
    return {
      files,
      groups,
      reuseFile(path: string, fingerprint: string) {
        assertCurrent();
        const current = files.get(path);
        if (current?.fingerprint === fingerprint) return current;
        if (current && entry) {
          // The provider returned different evidence even at this revision.
          // A failed reassessment must not leave the disproven report visible.
          files.delete(path);
          entry.files.delete(path);
          entry.evictedOrder = Math.max(entry.evictedOrder, order);
          entry.pull = undefined;
          epoch = ++entry.epoch;
        }
        const hit =
          entry?.history.get(fingerprint) ?? candidates.get(fingerprint);
        if (!hit || hit.path !== path) return;
        saveFile(hit);
        return hit;
      },
      saveFile,
      savePull(report: PullReport) {
        assertCurrent();
        if (!entry) return;
        entry.pull = { stamp: details.queueStamp, report };
        entry.epoch++;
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
    const slot = this.entry(url, number, revision, model, length);
    const order = ++this.order;
    return (file: CachedFileReport) => {
      if (!slot?.active()) return;
      const entry = slot.entry;
      // Disjoint refreshes may finish in any order. An older writer must not
      // replace a later assessment, including one which has since been evicted.
      const current = entry.files.get(file.path);
      if (order < (current?.order ?? entry.evictedOrder)) return;
      remember(entry, file, order);
    };
  }
}
