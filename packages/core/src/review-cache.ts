import { createHash, randomUUID } from "node:crypto";
import {
  type CachedFileReport,
  type CommitAuditEntry,
  defaultReviewLength,
  type FileReport,
  type PullReport,
  type ReviewedPullDetails,
  type ReviewLength,
  reviewBudget,
  reviewLengths,
} from "./contracts";
import {
  descriptionPrompt,
  findingCheckInstruction,
  reviewCorrection,
  reviewPrompt,
  rubberduckInstruction,
} from "./prompts";
import type { PullDetails } from "./pull-details";
import { reviewMetadata } from "./pull-report";
import { RepositoryError } from "./repositories";
import { excludedFileCategory, type ReviewProfile, scorecards } from "./risk";
import type { CacheScope } from "./sqlite-store";

interface SavedPull {
  stamp?: string;
  reviewedHead?: string;
  report: PullReport;
}

interface Entry {
  pull?: SavedPull;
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

type CurrentCommit = CommitAuditEntry & {
  revision?: string;
  stamp?: string;
  profile: string;
};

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
      "complete-file-chunks-v1",
      ...(Object.keys(scorecards) as ReviewProfile[]).flatMap((profile) =>
        (["file", "whole PR", "commit"] as const)
          .filter((scope) => scope !== "file" || profile !== "mixed")
          .map((scope) =>
            reviewPrompt(scope, reviewBudget(scope, length), profile),
          ),
      ),
      reviewCorrection("{{problem}}"),
      descriptionPrompt,
      findingCheckInstruction,
    ]),
  ]),
);
const rubberduckVersion = digest(rubberduckInstruction);

function profileKey(
  model?: string,
  length: ReviewLength = defaultReviewLength,
  guidance?: string,
) {
  return JSON.stringify([
    model,
    length,
    promptVersions.get(length),
    ...(model?.includes(",") ? [rubberduckVersion] : []),
    ...(guidance ? [digest(guidance)] : []),
  ]);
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
  private readonly unfinished = new Map<
    string,
    { url: string; reports: Map<number, FileReport> }
  >();

  chunkRun(
    url: string,
    number: number,
    revision: string,
    path: string,
    fingerprint: string,
    context: FileReport["context"],
    contentsDiff: boolean,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ) {
    const key = JSON.stringify([
      url,
      number,
      revision,
      path,
      fingerprint,
      context,
      contentsDiff,
      profileKey(model, length, guidance),
    ]);
    const run = this.unfinished.get(key) ?? {
      url,
      reports: new Map<number, FileReport>(),
    };
    retain(this.unfinished, key, run, 16);
    return { reports: run.reports, finish: () => this.unfinished.delete(key) };
  }
  private entries = new Map<string, Pull>();
  private display = new Map<
    string,
    {
      url: string;
      pull?: SavedPull;
      files: Map<string, CachedFileReport>;
      currentCommit?: CurrentCommit;
      audit: Map<string, CommitAuditEntry>;
    }
  >();
  private order = 0;
  private readonly running = new Map<
    string,
    Map<AbortController, "pull" | "commit" | "file" | "description">
  >();

  constructor(private readonly sourceStore?: CacheScope) {}

  async runReview<T>(
    url: string,
    number: number,
    scope: "pull" | "commit" | "file" | "description",
    fresh: boolean,
    signal: AbortSignal,
    run: (signal: AbortSignal) => Promise<T>,
  ) {
    signal.throwIfAborted();
    const key = JSON.stringify([url, number]);
    const jobs =
      this.running.get(key) ??
      new Map<AbortController, "pull" | "commit" | "file" | "description">();
    for (const [previous, kind] of jobs)
      if (
        fresh ||
        ((scope === "pull" || scope === "commit") && kind === "commit")
      )
        previous.abort();
    const job = new AbortController();
    jobs.set(job, scope);
    this.running.set(key, jobs);
    try {
      return await run(AbortSignal.any([signal, job.signal]));
    } finally {
      jobs.delete(job);
      if (!jobs.size) this.running.delete(key);
    }
  }

  reviewedTip(
    url: string,
    number: number,
    stamp: string | undefined,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ) {
    const pull = this.load(url, number);
    if (!stamp || !pull || pull.stamp !== stamp) return;
    const profile = profileKey(model, length, guidance);
    const entry = pull.profiles.get(profile);
    const saved = entry?.pull ?? this.savedPull(pull, number, profile);
    if (!saved || saved.stamp !== stamp) return;
    return {
      revision: pull.revision.id,
      report: saved.report,
      matchingFile: (
        path: string,
        fingerprint: string,
        context?: FileReport["context"],
      ) => {
        const file =
          entry?.files.get(path)?.file ??
          this.sourceStore?.get<CachedFileReport>(
            url,
            JSON.stringify([
              "review-files",
              number,
              profile,
              pull.fileGeneration,
            ]),
            path,
          );
        return file?.fingerprint === fingerprint &&
          !file.report.findingCheck &&
          file.report.context === context
          ? file
          : undefined;
      },
    };
  }

  private memoryDisplay(url: string, number: number) {
    const key = JSON.stringify([url, number]);
    let item = this.display.get(key);
    if (!item) {
      item = { url, files: new Map(), audit: new Map() };
      retain(this.display, key, item, 24);
    }
    return item;
  }

  private lastPull(url: string, number: number) {
    return (
      this.sourceStore?.latest<SavedPull>(url, [
        "review-pull",
        `[${number},`,
      ])[0] ?? this.display.get(JSON.stringify([url, number]))?.pull
    );
  }

  // A provider can omit revision information. Keep successes for display,
  // never in a profile's reusable evidence, and detach writers on revocation.
  private unversionedWriter(
    url: string,
    number: number,
    reviewedHead?: string,
  ) {
    const memory = this.memoryDisplay(url, number);
    const active = () =>
      this.display.get(JSON.stringify([url, number])) === memory;
    return {
      saveFile: (file: CachedFileReport) => {
        if (!active()) return;
        if (this.sourceStore)
          this.sourceStore.set(
            url,
            JSON.stringify(["review-history", number, null]),
            file.path,
            file,
          );
        else retain(memory.files, file.path, file, 128);
      },
      savePull: (report: PullReport) => {
        if (!active()) return;
        const saved = { report, reviewedHead };
        if (this.sourceStore)
          this.sourceStore.set(
            url,
            "review-pull",
            JSON.stringify([number, null]),
            saved,
          );
        else memory.pull = saved;
      },
    };
  }

  displayRating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ) {
    const current = this.rating(url, number, stamp, model, length, guidance);
    if (current) return current;
    const last = this.lastPull(url, number);
    if (last) return { ...last.report, previous: true as const };
    const memory = this.display.get(JSON.stringify([url, number]));
    if (
      memory?.files.size ||
      this.sourceStore?.latest(url, [`["review-history",${number},`]).length
    )
      return "partial" as const;
  }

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
    this.unfinished.clear();
    this.display.clear();
    this.entries.clear();
    this.sourceStore?.clear();
  }

  forget(url: string) {
    for (const [key, run] of this.unfinished)
      if (run.url === url) this.unfinished.delete(key);
    for (const [key, item] of this.display)
      if (item.url === url) this.display.delete(key);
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
    guidance?: string,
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
    const profile = profileKey(model, length, guidance);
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
    guidance?: string,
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
      const metadata = reviewMetadata(details);
      const evidence = digest([
        metadata,
        details.files,
        details.queueStamp,
        ...(metadata.partial ? [details.title, details.description] : []),
      ]);
      if (pull.evidence !== evidence) {
        invalidate(pull);
        changed = true;
      }
      pull.evidence = evidence;
      pull.stamp = details.queueStamp;
    }
    if (changed) this.saveHead(pull, number);
    const profile = profileKey(model, length, guidance);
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
    // Retire the aggregate from evidence reuse without destroying its last
    // completed result or changing its original completion order.
    const archivePull = () =>
      store?.move(
        url,
        "review-pull",
        pullKey(),
        JSON.stringify([number, profile, "previous"]),
      );
    const memory = store ? undefined : this.memoryDisplay(url, number);
    return {
      entry,
      storedFiles: () => store?.values<CachedFileReport>(url, current),
      storedFile: (path: string) =>
        store?.get<CachedFileReport>(url, current, path),
      historicalFile: (fingerprint: string) =>
        store?.get<CachedFileReport>(url, history, fingerprint),
      saveFile(file: CachedFileReport, order: number) {
        store?.transaction(() => {
          archivePull();
          store.set(url, current, file.path, file);
          store.set(url, history, file.fingerprint, file);
        });
        remember(entry, file, order);
        if (memory) retain(memory.files, file.path, file, 128);
      },
      discardFile(path: string) {
        store?.transaction(() => {
          archivePull();
          store.delete(url, current, path);
        });
      },
      savePull(report: PullReport) {
        const saved = {
          stamp: details?.queueStamp,
          reviewedHead: details?.headCommit,
          report,
        };
        store?.set(url, "review-pull", pullKey(), saved);
        entry.pull = saved;
        if (memory) memory.pull = saved;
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
    guidance?: string,
  ): ReviewedPullDetails {
    const slot = this.entry(
      url,
      number,
      details.revision,
      model,
      length,
      guidance,
      details,
    );
    const { queueStamp: _stamp, ...result } = details;
    const head = this.currentCommit(url, number);
    const commit =
      head &&
      head.profile === profileKey(model, length, guidance) &&
      details.revision &&
      head.revision === details.revision &&
      head.id === details.headCommit &&
      head.stamp === details.queueStamp
        ? { id: head.id, report: head.report }
        : undefined;
    const files = new Map(
      slot?.storedFiles()?.map((file) => [file.path, file]),
    );
    for (const { file } of slot?.entry.files.values() ?? [])
      files.set(file.path, file);
    const pull = slot?.entry.pull?.report;
    if (!pull && !files.size && !commit) return result;
    return {
      ...result,
      cached: {
        pull,
        files: [...files.values()],
        ...(commit && { commits: [commit] }),
      },
    };
  }

  private currentCommit(url: string, number: number) {
    return (
      this.sourceStore?.get<CurrentCommit>(
        url,
        "review-current-commit",
        String(number),
      ) ?? this.display.get(JSON.stringify([url, number]))?.currentCommit
    );
  }

  clearCurrentCommit(url: string, number: number, id?: string) {
    if (id && this.currentCommit(url, number)?.id !== id) return;
    this.sourceStore?.delete(url, "review-current-commit", String(number));
    const memory = this.display.get(JSON.stringify([url, number]));
    if (memory) delete memory.currentCommit;
  }

  // Display fallbacks are deliberately separate from beginPull / reuseFile.
  // Their paths and SHAs must still be present in the live provider listing.
  restoreDisplayed(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ): ReviewedPullDetails {
    const result = this.restore(url, number, details, model, length, guidance);
    const memory = this.display.get(JSON.stringify([url, number]));
    const files = new Map(
      result.cached?.files.map((file) => [file.path, file]),
    );
    const paths = new Set(
      details.files.items
        .filter((file) => !excludedFileCategory(file.path))
        .map((file) => file.path),
    );
    for (const path of files.keys()) if (!paths.has(path)) files.delete(path);
    const ids = new Set(details.commits.items.map(({ id }) => id));
    if (details.headCommit) ids.add(details.headCommit);
    if (files.size < paths.size) {
      const previous =
        this.sourceStore?.latest<CachedFileReport>(
          url,
          [`["review-history",${number},`],
          "path",
        ) ??
        memory?.files.values() ??
        [];
      for (const file of previous)
        if (paths.has(file.path) && !files.has(file.path))
          files.set(file.path, {
            ...file,
            report: { ...file.report, previous: true },
          });
    }
    // Old installations saved a single report per SHA/profile. Those reports
    // remain readable, but can never become the current head assessment.
    const history = (
      this.sourceStore
        ?.history<CommitAuditEntry>(url, `["review-commit",${number},`)
        .map(({ value, written }) => ({
          ...value,
          reviewedAt: value.reviewedAt ?? written,
        })) ?? Array.from(memory?.audit.values() ?? []).reverse()
    ).filter(({ id }) => ids.has(id));
    const last = result.cached?.pull ? undefined : this.lastPull(url, number);
    const outdatedHead =
      last?.reviewedHead &&
      details.headCommit &&
      last.reviewedHead.toLowerCase() !== details.headCommit.toLowerCase()
        ? last.reviewedHead
        : undefined;
    const pull =
      result.cached?.pull ??
      (last ? { ...last.report, previous: true as const } : undefined);
    if (pull || files.size || result.cached?.commits?.length || history.length)
      result.cached = {
        pull,
        ...(outdatedHead && { outdatedHead }),
        files: [...files.values()],
        ...(result.cached?.commits && { commits: result.cached.commits }),
        ...(history.length && { commitHistory: history }),
      };
    else delete result.cached;
    return result;
  }

  saveCommit(
    url: string,
    number: number,
    id: string,
    report: PullReport,
    revision: string | undefined,
    stamp: string | undefined,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ) {
    const item = { id, report, reviewedAt: report.reviewedAt ?? Date.now() };
    const key = randomUUID();
    const current = {
      ...item,
      revision,
      stamp,
      profile: profileKey(model, length, guidance),
    };
    const store = this.sourceStore;
    if (store)
      store.transaction(() => {
        store.set(
          url,
          JSON.stringify(["review-commit", number, "audit"]),
          key,
          item,
        );
        store.set(url, "review-current-commit", String(number), current);
      });
    else {
      const memory = this.memoryDisplay(url, number);
      retain(memory.audit, key, item, 256);
      memory.currentCommit = current;
    }
    return item.reviewedAt;
  }

  beginPull(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
    fresh = false,
    guidance?: string,
  ) {
    if (fresh) {
      // Only a confirmed rerun of a completed head discards file reviews.
      // A failed or cancelled overview may have left valid file evidence.
      const lastHead = this.lastPull(url, number)?.reviewedHead;
      if (
        lastHead &&
        details.headCommit &&
        lastHead.toLowerCase() === details.headCommit.toLowerCase()
      ) {
        const key = JSON.stringify([url, number]);
        this.sourceStore?.clearReview(url, number);
        this.entries.delete(key);
        const audit = this.display.get(key)?.audit;
        this.display.delete(key);
        if (audit) this.memoryDisplay(url, number).audit = audit;
      }
    }
    const slot = this.entry(
      url,
      number,
      details.revision,
      model,
      length,
      guidance,
      details,
    );
    const entry = slot?.entry;
    const unversioned = slot
      ? undefined
      : this.unversionedWriter(url, number, details.headCommit);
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
      if (!entry) return unversioned?.saveFile(file);
      slot?.saveFile(file, order);
      epoch = entry.epoch;
    };
    return {
      files,
      currentPull: entry?.pull?.report,
      currentFile(path: string) {
        assertCurrent();
        return files.get(path) ?? slot?.storedFile(path);
      },
      reuseFile(
        path: string,
        fingerprint: string,
        context?: FileReport["context"],
      ) {
        assertCurrent();
        const current = files.get(path) ?? slot?.storedFile(path);
        if (
          current?.fingerprint === fingerprint &&
          current.report.context === context &&
          (current.report.findingCheck !== "related" ||
            context === "whole-file")
        ) {
          files.set(path, current);
          return current;
        }
        if (current && entry) {
          // The provider returned different evidence even at this revision.
          // Keep the previous report for display only, never as verified evidence.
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
        if (
          !hit ||
          hit.report.findingCheck ||
          hit.path !== path ||
          hit.report.context !== context
        )
          return;
        saveFile(hit);
        return hit;
      },
      saveFile,
      savePull(report: PullReport) {
        assertCurrent();
        (slot ?? unversioned)?.savePull(report);
        epoch = entry?.epoch;
      },
    };
  }

  fileWriter(
    url: string,
    number: number,
    revision?: string,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ) {
    const slot = this.entry(url, number, revision, model, length, guidance);
    if (!slot) return this.unversionedWriter(url, number).saveFile;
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
