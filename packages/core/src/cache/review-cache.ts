import {
  type CachedFileReport,
  type FileReport,
  fileReviewAtHead,
  type PullReport,
  type ReviewedPullDetails,
} from "../contracts/reports";
import type { ReviewLength } from "../contracts/review-options";
import type { PullDetails } from "../pulls/context";
import { descriptionKey } from "../pulls/revision";
import { RepositoryError } from "../repository/errors";
import { ReviewHistory } from "./history";
import { profileKey } from "./profile";
import { currentDescription, sameComparison } from "./pull-evidence";
import { retain } from "./retention";
import { RevisionEntries } from "./revision-entries";
import type { CacheScope } from "./sqlite-store";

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
  private order = 0;
  private readonly running = new Map<
    string,
    Map<AbortController, "pull" | "commit" | "file" | "description">
  >();

  private readonly history: ReviewHistory;
  private readonly revisions: RevisionEntries;
  constructor(private readonly sourceStore?: CacheScope) {
    this.history = new ReviewHistory(sourceStore);
    this.revisions = new RevisionEntries(this.history, sourceStore);
  }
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
    return this.revisions.reviewedTip(
      url,
      number,
      stamp,
      model,
      length,
      guidance,
    );
  }
  displayRating(
    url: string,
    number: number,
    stamp?: string,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ) {
    const current = this.revisions.savedRating(
      url,
      number,
      stamp,
      model,
      length,
      guidance,
    );
    if (current)
      return { ...current.report, reviewedHead: current.reviewedHead };
    return this.history.previousRating(url, number);
  }
  clear() {
    this.unfinished.clear();
    this.history.clear();
    this.revisions.clear();
    this.sourceStore?.clear();
  }

  forget(url: string) {
    for (const [key, run] of this.unfinished)
      if (run.url === url) this.unfinished.delete(key);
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
    guidance?: string,
  ) {
    return this.revisions.savedRating(
      url,
      number,
      stamp,
      model,
      length,
      guidance,
    )?.report;
  }
  restore(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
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
    const head = this.history.currentCommit(url, number);
    const commit =
      head &&
      head.profile === profileKey(model, length, guidance) &&
      details.revision &&
      head.revision === details.revision &&
      head.id === details.headCommit &&
      sameComparison(head.stamp, details.queueStamp)
        ? { id: head.id, report: head.report }
        : undefined;
    const files = new Map(
      slot?.storedFiles()?.map((file) => [file.path, file]),
    );
    for (const { file } of slot?.entry.files.values() ?? [])
      files.set(file.path, file);
    const saved = slot?.entry.pull?.report;
    const pull = saved && currentDescription(saved, descriptionKey(details));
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

  clearCurrentCommit(url: string, number: number, id?: string) {
    this.history.clearCurrentCommit(url, number, id);
  }
  restoreDisplayed(
    url: string,
    number: number,
    details: PullDetails,
    model?: string,
    length?: ReviewLength,
    guidance?: string,
  ): ReviewedPullDetails {
    const result = this.restore(url, number, details, model, length, guidance);
    return this.history.addHistory(result, url, number, details);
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
    return this.history.saveCommit(
      url,
      number,
      id,
      report,
      revision,
      stamp,
      model,
      length,
      guidance,
    );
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
      const lastHead = this.history.lastPull(url, number)?.reviewedHead;
      if (
        lastHead &&
        details.headCommit &&
        lastHead.toLowerCase() === details.headCommit.toLowerCase()
      ) {
        this.sourceStore?.clearReview(url, number);
        this.revisions.resetPull(url, number);
        this.history.resetPull(url, number);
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
      const report = fileReviewAtHead(file.report, details.headCommit);
      if (report !== file.report) file = { ...file, report };
      files.set(file.path, file);
      if (slot) {
        slot.saveFile(file, order);
        epoch = slot.entry.epoch;
      } else unversioned?.saveFile(file);
      return file;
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
        return saveFile(hit);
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
      if (order < (current?.order ?? entry.evictedOrder)) return;
      slot.saveFile(file, order);
    };
  }
}
