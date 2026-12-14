import { randomUUID } from "node:crypto";
import type {
  CachedFileReport,
  FileReport,
  PullReport,
} from "../contracts/reports";
import type { ReviewGuidance, ReviewLength } from "../contracts/review-options";
import { recordFileCacheMiss } from "../observability/review-metrics";
import type { PullDetails } from "../pulls/context";
import { sameComparison, stampAtRevision } from "../pulls/list/review-stamp";
import { ReviewSupersededError } from "../repository/errors";
import { outdatedReviewHead } from "../repository/object-id";
import { highestReviewLevel } from "../review/reports/risk";
import { fileReviewHistory } from "./file-review-history";
import { type ReviewHistory, readSavedPull, type SavedPull } from "./history";
import { displayCoverage } from "./overview-breakdown";
import { profileKey } from "./profile";
import {
  currentDescription,
  fileReportGroup,
  sameFileReviewInputs,
} from "./pull-evidence";
import { retain } from "./retention";
import {
  type Entry,
  guardReviewRead,
  invalidate,
  type Pull,
  PullSlots,
  remember,
  type StoredHead,
  saveHead,
  updateEvidence,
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
  guardRead(url: string, number: number) {
    return guardReviewRead(url, () => this.load(url, number));
  }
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
    guidance?: ReviewGuidance,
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
    const saved = this.savedPull(pull, number, profile);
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
        const file = this.sourceStore
          ? this.sourceStore.get<CachedFileReport>(
              url,
              fileReportGroup(number, profile, pull.fileGeneration),
              path,
            )
          : entry?.files.get(path)?.file;
        if (
          file?.fingerprint === fingerprint &&
          !file.report.findingCheck &&
          file.report.context === context
        )
          return file;
        recordFileCacheMiss(!!file);
      },
    };
  }

  private load(url: string, number: number) {
    const key = JSON.stringify([url, number]);
    const loaded = this.entries.get(key);
    if (!this.sourceStore) return loaded;
    const head = this.sourceStore.get<StoredHead>(
      url,
      "review-head",
      String(number),
    );
    if (
      loaded &&
      head?.pullGeneration === loaded.pullGeneration &&
      head.fileGeneration === loaded.fileGeneration
    )
      return loaded;
    if (!head) return;
    // Reading queue badges must not evict a running PR's synthesis slot.
    return { ...head, url, profiles: new Map<string, Entry>() };
  }

  private savedPull(pull: Pull, number: number, profile: string) {
    if (!this.sourceStore) return pull.profiles.get(profile)?.pull;
    return readSavedPull(
      this.sourceStore.get<SavedPull>(
        pull.url,
        "review-pull",
        JSON.stringify([number, profile, pull.pullGeneration]),
      ),
    );
  }

  savedRating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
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
    // A delayed list row cannot establish that the reviewed comparison changed.
    if (!matchesList) return;
    const sameWording = pull.stamp === stamp || caughtUp === stamp;
    // Prompt a live wording check after the file pass, never reject a writer
    // based on an advisory (and possibly older) list response.
    for (const entry of pull.profiles.values())
      entry.listWordingHint = sameWording ? undefined : stamp;
    const profile = profileKey(model, length, guidance);
    const result = this.savedPull(pull, number, profile);
    if (!result || !sameComparison(verified(result.stamp), verified(stamp)))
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
    guidance?: ReviewGuidance,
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
    const renewHead = () => saveHead(pull, number, this.sourceStore);
    if (details) updateEvidence(pull, details, number, this.sourceStore);
    else if (changed) renewHead();
    const profile = profileKey(model, length, guidance);
    const entry: Entry = pull.profiles.get(profile) ?? {
      files: new Map(),
      history: new Map(),
      epoch: 0,
      wordingEpoch: 0,
      evictedOrder: 0,
    };
    entry.pull = this.savedPull(pull, number, profile);
    this.entries.profile(key, pull, profile, entry);
    if (outdatedReviewHead(entry.pull?.reviewedHead, details?.headCommit)) {
      // The overview's recorded source takes precedence over its cache slot.
      invalidate(pull, revision);
      renewHead();
    }
    const head = pull.revision;
    const store = this.sourceStore;
    const current = fileReportGroup(number, profile, pull.fileGeneration);
    const history = fileReviewHistory(
      store,
      pull,
      number,
      profileKey(model, length, guidance, "file"),
      profile,
    );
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
    const currentFile = (path: string) =>
      store
        ? store.get<CachedFileReport>(url, current, path)
        : entry.files.get(path)?.file;
    const wordingEpoch = entry.wordingEpoch;
    const listWordingHint = entry.listWordingHint;
    const count = details && this.history.overviewCount(url, number, details);
    return {
      entry,
      get expectedChangeCount() {
        return count?.current();
      },
      wordingChanged: () =>
        entry.wordingEpoch !== wordingEpoch ||
        (entry.listWordingHint !== undefined &&
          entry.listWordingHint !== listWordingHint),
      currentFiles: () =>
        store
          ? store.values<CachedFileReport>(url, current)
          : Array.from(entry.files.values(), ({ file }) => file),
      currentFile,
      historicalFile: (fingerprint: string) =>
        store ? history.get(fingerprint) : entry.history.get(fingerprint),
      missReason: history.missReason,
      saveFile(file: CachedFileReport, order: number) {
        const previous = currentFile(file.path);
        const equivalent = sameFileReviewInputs(previous, file);
        store?.transaction(() => {
          if (!equivalent) archivePull();
          store.set(url, current, file.path, file);
          store.set(url, history.kind, file.fingerprint, file);
          renewHead();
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
        if (entry.wordingEpoch !== wordingEpoch)
          throw new ReviewSupersededError(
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
        store?.transaction(() => {
          count?.save(report);
          store.set(url, "review-pull", pullKey(), saved);
          renewHead();
        });
        if (memory) {
          count?.save(report);
          memory.pull = saved;
        }
        entry.pull = saved;
        entry.epoch++;
      },
      active: () =>
        this.entries.get(key) === pull &&
        pull.revision === head &&
        pull.profiles.get(profile) === entry,
    };
  }
}
