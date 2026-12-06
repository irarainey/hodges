import { randomUUID } from "node:crypto";
import type {
  CachedFileReport,
  FileReport,
  PullReport,
} from "../contracts/reports";
import type { ReviewLength } from "../contracts/review-options";
import type { PullDetails } from "../pulls/context";
import { sameComparison, stampAtRevision } from "../pulls/list/review-stamp";
import { descriptionKey } from "../pulls/revision";
import { RepositoryError } from "../repository/errors";
import { outdatedReviewHead } from "../repository/object-id";
import { highestReviewLevel } from "../review/reports/risk";
import type { ReviewHistory } from "./history";
import { displayCoverage } from "./overview-breakdown";
import { profileKey } from "./profile";
import {
  currentDescription,
  fileReportGroup,
  matchesLegacyFiles,
  pullEvidenceKeys,
  sameFileReviewInputs,
} from "./pull-evidence";
import { retain } from "./retention";
import {
  type Entry,
  invalidate,
  type Pull,
  PullSlots,
  remember,
  type StoredHead,
} from "./revision-state";
import type { CacheScope } from "./sqlite-store";

export class RevisionEntries {
  constructor(
    private readonly history: ReviewHistory,
    private readonly sourceStore: CacheScope | undefined,
    running: (key: string) => boolean,
  ) {
    this.entries = new PullSlots(running);
  }
  private readonly entries: PullSlots;
  finished(key: string) {
    this.entries.finished(key);
  }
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
      sameComparison(
        stampAtRevision(url, comparison.revision, pull.stamp),
        stampAtRevision(url, comparison.revision, comparison.queueStamp),
      )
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
    revision?: string,
  ) {
    const pull = this.load(url, number);
    const verified = (value?: string) =>
      stampAtRevision(
        url,
        pull?.revision.id === revision ? revision : undefined,
        value,
      );
    const matches = (saved?: string) =>
      preview
        ? sameComparison(verified(saved), verified(stamp))
        : verified(saved) === verified(stamp);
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
    const verified = (value?: string) =>
      stampAtRevision(url, pull.revision.id, value);
    const caughtUp = stampAtRevision(
      url,
      pull.revision.id,
      pull.stamp,
      "source",
    );
    const matchesList =
      sameComparison(pull.stamp, stamp) || sameComparison(caughtUp, stamp);
    const sameWording = pull.stamp === stamp || caughtUp === stamp;
    if (!sameWording) {
      if (matchesList) {
        // A list read can't certify the full Azure wording. Leave the last
        // verified details stamp intact, but reject writers using old text.
        for (const entry of pull.profiles.values()) entry.wordingEpoch++;
      } else if (sameComparison(verified(pull.stamp), verified(stamp))) {
        // A list-only merge tip change is not a verified new Azure iteration.
        return;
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
    if (
      !result ||
      !matchesList ||
      !sameComparison(verified(result.stamp), verified(stamp))
    )
      return;
    const report =
      !pull.fileList && result.stamp === stamp
        ? result.report
        : currentDescription(
            result.report,
            sameWording ? pull.descriptionKey : undefined,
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
    this.entries.touch(key, pull);
    if (details) {
      const stamp = stampAtRevision(url, revision, details.queueStamp);
      const { evidence, fileList } = pullEvidenceKeys({
        ...details,
        queueStamp: stamp,
      });
      if (pull.evidence !== evidence) {
        if (
          sameComparison(stampAtRevision(url, revision, pull.stamp), stamp) &&
          (pull.fileList === fileList ||
            (!pull.fileList &&
              matchesLegacyFiles(details, pull.stamp, pull.evidence)))
        ) {
          // File writers use the same code; only synthesis depends on the wording.
          for (const entry of pull.profiles.values()) entry.wordingEpoch++;
        } else invalidate(pull);
        changed = true;
      }
      if (pull.fileList !== fileList || pull.stamp !== details.queueStamp)
        changed = true;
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
    this.entries.profile(key, pull, profile, entry);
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
