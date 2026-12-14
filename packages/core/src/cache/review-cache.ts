import {
  type CachedFileReport,
  type FileReport,
  fileReviewAtHead,
  type PullReport,
  type ReviewedPullDetails,
} from "../contracts/reports";
import type { ReviewGuidance, ReviewLength } from "../contracts/review-options";
import type { PullDetails } from "../pulls/context";
import { descriptionKey } from "../pulls/revision";
import { ReviewSupersededError } from "../repository/errors";
import { reusableHistory } from "./file-review-history";
import { displayedCommit, ReviewHistory } from "./history";
import { openingReview } from "./opening-review";
import { profileKey } from "./profile";
import { currentDescription, sameFileReviewInputs } from "./pull-evidence";
import { ReviewCheckpoints } from "./review-checkpoints";
import { RevisionEntries } from "./revision-entries";
import type { CacheScope } from "./sqlite-store";

type ReviewScope = "pull" | "commit" | "file" | "description" | "overview";

// Owned by one authenticated host session. History contains only completed
// assessments, never raw patches; an exact fingerprint is required to promote one.
export class ReviewCache {
  readonly checkpoints = new ReviewCheckpoints();
  private order = 0;
  private readonly running = new Map<
    string,
    Map<AbortController, ReviewScope>
  >();

  private readonly history: ReviewHistory;
  private readonly revisions: RevisionEntries;
  constructor(readonly sourceStore?: CacheScope) {
    const active = (key: string) => this.running.has(key);
    this.history = new ReviewHistory(sourceStore, active);
    this.revisions = new RevisionEntries(this.history, sourceStore, active);
  }
  async runReview<T>(
    url: string,
    number: number,
    scope: ReviewScope,
    fresh: boolean,
    signal: AbortSignal,
    run: (signal: AbortSignal) => Promise<T>,
  ) {
    signal.throwIfAborted();
    const key = JSON.stringify([url, number]);
    const jobs =
      this.running.get(key) ?? new Map<AbortController, ReviewScope>();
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
      if (!jobs.size) {
        this.running.delete(key);
        this.revisions.finished(key);
        this.history.finished();
      }
    }
  }

  reviewedTip(
    url: string,
    number: number,
    stamp: string | undefined,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
    revision?: string,
  ) {
    return this.revisions.reviewedTip(
      url,
      number,
      stamp,
      model,
      length,
      guidance,
      false,
      revision,
    );
  }
  displayRating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
  ) {
    const current = this.revisions.savedRating(
      url,
      number,
      stamp,
      model,
      length,
      guidance,
      true,
    );
    return current ?? this.history.previousRating(url, number);
  }

  guardRead(url: string, number: number) {
    return this.revisions.guardRead(url, number);
  }
  openingReview(
    url: string,
    number: number,
    comparison: Pick<PullDetails, "headCommit" | "revision" | "queueStamp">,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
  ) {
    return openingReview(
      this.revisions,
      this.history,
      url,
      number,
      comparison,
      model,
      length,
      guidance,
    );
  }
  clear() {
    this.checkpoints.clear();
    this.history.clear();
    this.revisions.clear();
    this.sourceStore?.clear();
  }

  forget(url: string) {
    this.checkpoints.forget(url);
    this.history.forget(url);
    this.revisions.forget(url);
    this.sourceStore?.forget(url);
  }

  rating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
  ) {
    return this.revisions.savedRating(
      url,
      number,
      stamp,
      model,
      length,
      guidance,
    );
  }
  restore(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
    displayPreviousCommit = false,
  ): ReviewedPullDetails {
    const slot = this.revisions.entry(
      url,
      number,
      details.revision,
      model,
      length,
      guidance,
      details,
    );
    const { queueStamp: _stamp, ...result } = details;
    const head = this.history.matchingHeadCommit(url, number, details);
    const commit = displayedCommit(
      head,
      profileKey(model, length, guidance),
      displayPreviousCommit,
    );
    const files = slot?.currentFiles() ?? [];
    const saved = slot?.entry.pull?.report;
    const pull = saved && currentDescription(saved, descriptionKey(details));
    if (!pull && !files.length && !commit) return result;
    return {
      ...result,
      cached: {
        pull,
        files,
        ...(commit && { commits: [commit] }),
      },
    };
  }

  clearCurrentCommit(url: string, number: number, id?: string) {
    this.history.clearCurrentCommit(url, number, id);
  }
  restoreDisplayed(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
  ): ReviewedPullDetails {
    const result = this.restore(
      url,
      number,
      details,
      model,
      length,
      guidance,
      true,
    );
    return this.history.addHistory(result, url, number, details);
  }
  saveCommit(...args: Parameters<ReviewHistory["saveCommit"]>) {
    return this.history.saveCommit(...args);
  }
  beginPull(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
    fresh = false,
    guidance?: ReviewGuidance,
  ) {
    let resetForFresh = false;
    if (fresh) {
      // Only a confirmed rerun of a completed head discards file reviews.
      // A failed or cancelled overview may have left valid file evidence.
      const lastHead = this.history.lastPull(url, number)?.reviewedHead;
      if (
        lastHead &&
        details.headCommit &&
        lastHead.toLowerCase() === details.headCommit.toLowerCase()
      ) {
        this.sourceStore?.clearReview(url, number);
        this.revisions.resetPull(url, number);
        this.history.resetPull(url, number);
        resetForFresh = true;
      }
    }
    const slot = this.revisions.entry(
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
      : this.history.unversionedWriter(url, number, details.headCommit);
    // Keep the bounded warm candidates for this run: early cold misses in a
    // large PR must not evict later hits before their evidence can be checked.
    const warm = this.sourceStore ? undefined : entry;
    const candidates = new Map(warm?.history);
    const files = new Map(
      Array.from(
        warm?.files ?? [],
        ([path, { file }]) => [path, file] as const,
      ),
    );
    let epoch = entry?.epoch;
    const order = ++this.order;
    const changedEvidence = () =>
      new ReviewSupersededError(
        "The PR or a file review changed during synthesis. Regenerate the PR review.",
      );
    const assertCurrent = () => {
      if (slot && (!slot.active() || entry?.epoch !== epoch))
        throw changedEvidence();
    };
    const currentFile = (path: string) =>
      this.sourceStore && slot
        ? slot.currentFile(path)
        : (slot?.currentFile(path) ?? files.get(path));
    const saveFile = (file: CachedFileReport) => {
      assertCurrent();
      const report = fileReviewAtHead(file.report, details.headCommit);
      if (report !== file.report) file = { ...file, report };
      if (slot) {
        const latest = slot.entry.files.get(file.path);
        if (order < (latest?.order ?? slot.entry.evictedOrder)) {
          // A newer manual review wins even when it did not invalidate synthesis.
          const saved = slot.currentFile(file.path);
          if (!saved || !sameFileReviewInputs(saved, file))
            throw changedEvidence();
          files.set(file.path, saved);
          return saved;
        }
      }
      files.set(file.path, file);
      if (slot) {
        slot.saveFile(file, order);
        epoch = slot.entry.epoch;
      } else unversioned?.saveFile(file);
      return file;
    };
    return {
      files,
      assertCurrent,
      wordingChanged: () => slot?.wordingChanged() === true,
      currentPull: entry?.pull?.report,
      expectedChangeCount: slot?.expectedChangeCount,
      currentFile(path: string) {
        assertCurrent();
        return currentFile(path);
      },
      reuseFile(
        path: string,
        fingerprint: string,
        context?: FileReport["context"],
      ) {
        assertCurrent();
        const current = currentFile(path);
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
          slot?.historicalFile(fingerprint) ?? candidates.get(fingerprint);
        const reusable = reusableHistory(
          path,
          context,
          current,
          hit,
          resetForFresh,
          slot?.missReason,
        );
        return reusable && saveFile(reusable);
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
    guidance?: ReviewGuidance,
  ) {
    const slot = this.revisions.entry(
      url,
      number,
      revision,
      model,
      length,
      guidance,
    );
    if (!slot) return this.history.unversionedWriter(url, number).saveFile;
    const order = ++this.order;
    return (file: CachedFileReport) => {
      if (!slot?.active()) return;
      const entry = slot.entry;
      // Disjoint refreshes may finish in any order. An older writer must not
      // replace a later assessment, including one which has since been evicted.
      const current = entry.files.get(file.path);
      if (order < (current?.order ?? entry.evictedOrder)) return !!entry.pull;
      return slot.saveFile(file, order);
    };
  }
}
