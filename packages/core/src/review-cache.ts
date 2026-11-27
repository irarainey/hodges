import { createHash, randomUUID } from "node:crypto";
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
import { RepositoryError } from "./repositories";
import { type ReviewProfile, scorecards } from "./risk";
import type { CacheScope } from "./sqlite-store";

interface Entry {
  pull?: { stamp?: string; report: PullReport };
  // Only these reports have been verified for the current revision.
  files: Map<string, { file: CachedFileReport; order: number }>;
  history: Map<string, CachedFileReport>;
  epoch: number;
  evictedOrder: number;
}

interface StoredHead {
  revision: { id: string };
  evidence?: string;
  stamp?: string;
  fileGeneration: string;
  pullGeneration: string;
}

interface Pull extends StoredHead {
  url: string;
  profiles: Map<string, Entry>;
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

const promptVersions = new Map(
  reviewLengths.map((length) => [
    length,
    digest([
      ...(Object.keys(scorecards) as ReviewProfile[]).flatMap((profile) =>
        (["file", "whole PR", "commit"] as const)
          .filter((scope) => scope !== "file" || profile !== "mixed")
          .map((scope) =>
            reviewPrompt(scope, reviewBudget(scope, length), profile),
          ),
      ),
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

function commitKind(number: number, model?: string, length?: ReviewLength) {
  return JSON.stringify(["review-commit", number, profileKey(model, length)]);
}

function remember(entry: Entry, file: CachedFileReport, order: number) {
  const evicted = retain(entry.files, file.path, { file, order }, 128);
  if (evicted) entry.evictedOrder = Math.max(entry.evictedOrder, evicted.order);
  retain(entry.history, file.fingerprint, file, 128);
  entry.pull = undefined;
  entry.epoch++;
}

function invalidate(pull: Pull, revision?: string) {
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

// Owned by one authenticated host session. History contains only completed
// assessments, never raw patches; an exact fingerprint is required to promote one.
export class ReviewCache {
  private entries = new Map<string, Pull>();
  private order = 0;

  constructor(private readonly sourceStore?: CacheScope) {}

  private load(url: string, number: number) {
    const key = JSON.stringify([url, number]);
    const loaded = this.entries.get(key);
    if (loaded) return loaded;
    const head = this.sourceStore?.get<StoredHead>(
      url,
      "review-head",
      String(number),
    );
    if (!head) return;
    // Reading queue badges must not evict a running PR's synthesis slot.
    return { ...head, url, profiles: new Map<string, Entry>() };
  }

  private saveHead(pull: Pull, number: number) {
    const { profiles: _, url, ...head } = pull;
    this.sourceStore?.set(url, "review-head", String(number), head);
  }

  private savedPull(pull: Pull, number: number, profile: string) {
    return this.sourceStore?.get<NonNullable<Entry["pull"]>>(
      pull.url,
      "review-pull",
      JSON.stringify([number, profile, pull.pullGeneration]),
    );
  }

  clear() {
    this.entries.clear();
    this.sourceStore?.clear();
  }

  forget(url: string) {
    for (const [key, pull] of this.entries)
      if (pull.url === url) this.entries.delete(key);
    this.sourceStore?.forget(url);
  }

  rating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
  ) {
    if (!stamp) return;
    const pull = this.load(url, number);
    if (!pull) return;
    if (pull.stamp !== undefined && pull.stamp !== stamp) {
      // The queue stamp is opaque: a mismatch could also mean a new head.
      invalidate(pull, pull.revision.id);
      pull.evidence = undefined;
    }
    if (pull.stamp !== stamp) {
      pull.stamp = stamp;
      this.saveHead(pull, number);
    }
    const profile = profileKey(model, length);
    const result =
      pull.profiles.get(profile)?.pull ?? this.savedPull(pull, number, profile);
    return result?.stamp === stamp ? result.report : undefined;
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
      this.sourceStore?.delete(url, "review-head", String(number));
      return;
    }
    const previous = this.load(url, number);
    const pull: Pull = previous ?? {
      url,
      revision: { id: revision },
      profiles: new Map(),
      pullGeneration: randomUUID(),
      fileGeneration: randomUUID(),
    };
    let changed = !previous;
    if (pull.revision.id !== revision) {
      invalidate(pull, revision);
      pull.evidence = undefined;
      pull.stamp = undefined;
      changed = true;
    }
    retain(this.entries, key, pull, 24);
    if (details) {
      const evidence = digest([
        reviewMetadata(details),
        details.files,
        details.queueStamp,
      ]);
      if (pull.evidence !== evidence) {
        invalidate(pull);
        changed = true;
      }
      pull.evidence = evidence;
      pull.stamp = details.queueStamp;
    }
    if (changed) this.saveHead(pull, number);
    const profile = profileKey(model, length);
    const entry: Entry = pull.profiles.get(profile) ?? {
      pull: this.savedPull(pull, number, profile),
      files: new Map(),
      history: new Map(),
      epoch: 0,
      evictedOrder: 0,
    };
    retain(pull.profiles, profile, entry, 4);
    const head = pull.revision;
    const store = this.sourceStore;
    const current = JSON.stringify([
      "review-files",
      number,
      profile,
      pull.fileGeneration,
    ]);
    const history = JSON.stringify(["review-history", number, profile]);
    const pullKey = () =>
      JSON.stringify([number, profile, pull.pullGeneration]);
    return {
      entry,
      storedFiles: () => store?.values<CachedFileReport>(url, current),
      storedFile: (path: string) =>
        store?.get<CachedFileReport>(url, current, path),
      historicalFile: (fingerprint: string) =>
        store?.get<CachedFileReport>(url, history, fingerprint),
      saveFile(file: CachedFileReport, order: number) {
        store?.transaction(() => {
          store.delete(url, "review-pull", pullKey());
          store.set(url, current, file.path, file);
          store.set(url, history, file.fingerprint, file);
        });
        remember(entry, file, order);
      },
      discardFile(path: string) {
        store?.transaction(() => {
          store.delete(url, "review-pull", pullKey());
          store.delete(url, current, path);
        });
      },
      savePull(report: PullReport) {
        const saved = { stamp: details?.queueStamp, report };
        store?.set(url, "review-pull", pullKey(), saved);
        entry.pull = saved;
        entry.epoch++;
      },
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
    const kind = commitKind(number, model, length);
    const commits = details.commits.items.flatMap(({ id }) => {
      const item = this.sourceStore?.get<{ id: string; report: PullReport }>(
        url,
        kind,
        id,
      );
      return item ? [item] : [];
    });
    const files = new Map(
      slot?.storedFiles()?.map((file) => [file.path, file]),
    );
    for (const { file } of slot?.entry.files.values() ?? [])
      files.set(file.path, file);
    const pull = slot?.entry.pull?.report;
    if (!pull && !files.size && !commits.length) return result;
    return {
      ...result,
      cached: {
        pull,
        files: [...files.values()],
        ...(commits.length && { commits }),
      },
    };
  }

  cachedCommitIds(
    url: string,
    number: number,
    ids: string[],
    model?: string,
    length?: ReviewLength,
  ) {
    const saved = new Set(
      this.sourceStore?.keys(url, commitKind(number, model, length)),
    );
    return ids.filter((id) => saved.has(id));
  }

  saveCommit(
    url: string,
    number: number,
    id: string,
    report: PullReport,
    model?: string,
    length?: ReviewLength,
  ) {
    this.sourceStore?.set(url, commitKind(number, model, length), id, {
      id,
      report,
    });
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
      slot?.saveFile(file, order);
      epoch = entry.epoch;
    };
    return {
      files,
      reuseFile(path: string, fingerprint: string) {
        assertCurrent();
        const current = files.get(path) ?? slot?.storedFile(path);
        if (current?.fingerprint === fingerprint) {
          files.set(path, current);
          return current;
        }
        if (current && entry) {
          // The provider returned different evidence even at this revision.
          // A failed reassessment must not leave the disproven report visible.
          files.delete(path);
          slot?.discardFile(path);
          entry.files.delete(path);
          entry.evictedOrder = Math.max(entry.evictedOrder, order);
          entry.pull = undefined;
          epoch = ++entry.epoch;
        }
        const hit =
          entry?.history.get(fingerprint) ??
          candidates.get(fingerprint) ??
          slot?.historicalFile(fingerprint);
        if (!hit || hit.path !== path) return;
        saveFile(hit);
        return hit;
      },
      saveFile,
      savePull(report: PullReport) {
        assertCurrent();
        slot?.savePull(report);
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
      slot.saveFile(file, order);
    };
  }
}
