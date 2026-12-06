import { randomUUID } from "node:crypto";
import type {
  CachedFileReport,
  FileReport,
  PullReport,
} from "../contracts/reports";
import type { ReviewLength } from "../contracts/review-options";
import type { PullDetails } from "../pulls/context";
import { descriptionKey } from "../pulls/revision";
import { RepositoryError } from "../repository/errors";
import { outdatedReviewHead } from "../repository/object-id";
import { highestReviewLevel } from "../review/reports/risk";
import type { ReviewHistory, SavedPull } from "./history";
import { displayCoverage } from "./overview-breakdown";
import { digest, profileKey } from "./profile";
import {
  currentDescription,
  fileReportGroup,
  matchesLegacyFiles,
  pullEvidenceKey,
  sameComparison,
  sameFileReviewInputs,
} from "./pull-evidence";
import { retain } from "./retention";
import type { CacheScope } from "./sqlite-store";

interface Entry {
  pull?: SavedPull;
  // Only these reports have been verified for the current revision.
  files: Map<string, { file: CachedFileReport; order: number }>;
  history: Map<string, CachedFileReport>;
  epoch: number;
  wordingEpoch: number;
  evictedOrder: number;
}

interface StoredHead {
  revision: { id: string };
  evidence?: string;
  fileList?: string;
  descriptionKey?: string;
  stamp?: string;
  fileGeneration: string;
  pullGeneration: string;
}

interface Pull extends StoredHead {
  url: string;
  profiles: Map<string, Entry>;
}

function remember(entry: Entry, file: CachedFileReport, order: number) {
  const evicted = retain(entry.files, file.path, { file, order }, 128);
  if (evicted) entry.evictedOrder = Math.max(entry.evictedOrder, evicted.order);
  retain(entry.history, file.fingerprint, file, 128);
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

export class RevisionEntries {
  constructor(
    private readonly history: ReviewHistory,
    private readonly sourceStore?: CacheScope,
  ) {}
  private entries = new Map<string, Pull>();
  clear() {
    this.entries.clear();
  }
  forget(url: string) {
    for (const [key, pull] of this.entries)
      if (pull.url === url) this.entries.delete(key);
  }
  resetPull(url: string, number: number) {
    this.entries.delete(JSON.stringify([url, number]));
  }
  private fileLevel(
    pull: Pull,
    number: number,
    profile: string,
    head?: string,
  ) {
    if (!head) return;
    if (this.sourceStore)
      return this.sourceStore.fileLevel(
        pull.url,
        fileReportGroup(number, profile, pull.fileGeneration),
        head,
      );
    return highestReviewLevel(
      Array.from(
        pull.profiles.get(profile)?.files.values() ?? [],
        ({ file }) =>
          file.report.reviewedHead === head ? file.report.level : undefined,
      ),
    );
  }
  tabLevel(
    url: string,
    number: number,
    comparison: Pick<PullDetails, "revision" | "queueStamp" | "headCommit">,
    profile: string,
  ) {
    const pull = this.load(url, number);
    if (
      pull &&
      comparison.revision === pull.revision.id &&
      comparison.queueStamp &&
      sameComparison(pull.stamp, comparison.queueStamp)
    )
      return this.fileLevel(pull, number, profile, comparison.headCommit);
  }
  reviewedTip(
    url: string,
    number: number,
    stamp: string | undefined,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
    preview = false,
  ) {
    const pull = this.load(url, number);
    const matches = (saved?: string) =>
      preview ? sameComparison(saved, stamp) : saved === stamp;
    if (!stamp || !pull || !matches(pull.stamp)) return;
    const profile = profileKey(model, length, guidance);
    const entry = pull.profiles.get(profile);
    const saved = entry?.pull ?? this.savedPull(pull, number, profile);
    if (!saved || !matches(saved.stamp)) return;
    return {
      revision: pull.revision.id,
      reviewedHead: saved.reviewedHead,
      commitCount: saved.commitCount,
      report: saved.report,
      displayCoverage: () =>
        displayCoverage(this.sourceStore, url, number, pull, profile, saved),
      matchingFile: (
        path: string,
        fingerprint: string,
        context?: FileReport["context"],
      ) => {
        const file =
          entry?.files.get(path)?.file ??
          this.sourceStore?.get<CachedFileReport>(
            url,
            fileReportGroup(number, profile, pull.fileGeneration),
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

  savedRating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
    display = false,
  ) {
    if (!stamp) return;
    const pull = this.load(url, number);
    if (!pull) return;
    if (pull.stamp !== stamp) {
      if (sameComparison(pull.stamp, stamp)) {
        // A list read can't certify the full Azure wording. Leave the last
        // verified details stamp intact, but reject writers using old text.
        for (const entry of pull.profiles.values()) entry.wordingEpoch++;
      } else {
        if (pull.stamp !== undefined) invalidate(pull, pull.revision.id);
        pull.evidence = undefined;
        pull.fileList = undefined;
        pull.stamp = stamp;
        this.saveHead(pull, number);
      }
    }
    const profile = profileKey(model, length, guidance);
    const result =
      pull.profiles.get(profile)?.pull ?? this.savedPull(pull, number, profile);
    if (!result || !sameComparison(result.stamp, stamp)) return;
    const report =
      !pull.fileList && result.stamp === stamp
        ? result.report
        : currentDescription(
            result.report,
            pull.stamp === stamp ? pull.descriptionKey : undefined,
          );
    return display
      ? {
          ...report,
          reviewedHead: result.reviewedHead,
          fileReviewLevel: this.fileLevel(
            pull,
            number,
            profile,
            result.reviewedHead,
          ),
        }
      : report;
  }

  entry(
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
      pull.fileList = undefined;
      pull.stamp = undefined;
      changed = true;
    }
    retain(this.entries, key, pull, 24);
    if (details) {
      const evidence = pullEvidenceKey(details);
      const fileList = digest(details.files);
      if (pull.evidence !== evidence) {
        if (
          sameComparison(pull.stamp, details.queueStamp) &&
          (pull.fileList === fileList ||
            (!pull.fileList &&
              matchesLegacyFiles(details, pull.stamp, pull.evidence)))
        ) {
          // File writers use the same code; only synthesis depends on the wording.
          for (const entry of pull.profiles.values()) entry.wordingEpoch++;
        } else invalidate(pull);
        changed = true;
      }
      if (pull.fileList !== fileList) changed = true;
      pull.fileList = fileList;
      pull.descriptionKey = descriptionKey(details);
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
      wordingEpoch: 0,
      evictedOrder: 0,
    };
    retain(pull.profiles, profile, entry, 4);
    if (outdatedReviewHead(entry.pull?.reviewedHead, details?.headCommit)) {
      // The overview's recorded source takes precedence over its cache slot.
      invalidate(pull, revision);
      this.saveHead(pull, number);
    }
    const head = pull.revision;
    const store = this.sourceStore;
    const current = fileReportGroup(number, profile, pull.fileGeneration);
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
    const memory = store ? undefined : this.history.memoryDisplay(url, number);
    const storedFile = (path: string) =>
      store?.get<CachedFileReport>(url, current, path);
    const wordingEpoch = entry.wordingEpoch;
    const wordingChanged = () => entry.wordingEpoch !== wordingEpoch;
    return {
      entry,
      wordingChanged,
      storedFiles: () => store?.values<CachedFileReport>(url, current),
      storedFile,
      historicalFile: (fingerprint: string) =>
        store?.get<CachedFileReport>(url, history, fingerprint),
      saveFile(file: CachedFileReport, order: number) {
        const previous =
          entry.files.get(file.path)?.file ?? storedFile(file.path);
        const equivalent = sameFileReviewInputs(previous, file);
        store?.transaction(() => {
          if (!equivalent) archivePull();
          store.set(url, current, file.path, file);
          store.set(url, history, file.fingerprint, file);
        });
        if (!equivalent) {
          entry.pull = undefined;
          entry.epoch++;
        }
        remember(entry, file, order);
        if (memory) retain(memory.files, file.path, file, 128);
        return !!entry.pull;
      },
      discardFile(path: string) {
        store?.transaction(() => {
          archivePull();
          store.delete(url, current, path);
        });
      },
      savePull(report: PullReport) {
        if (wordingChanged())
          throw new RepositoryError(
            "The PR wording changed during synthesis. Regenerate the PR review.",
          );
        const saved = {
          stamp: details?.queueStamp,
          reviewedHead: details?.headCommit,
          ...(details && {
            commitCount: {
              count: details.commits.items.length,
              truncated: details.commits.truncated,
            },
          }),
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
}
