import { randomUUID } from "node:crypto";
import type {
  CachedFileReport,
  CommitAuditEntry,
  PullReport,
  ReviewedPullDetails,
} from "../contracts/reports";
import type { ReviewGuidance, ReviewLength } from "../contracts/review-options";
import type { PullDetails } from "../pulls/context";
import { sameComparison, stampAtRevision } from "../pulls/list/review-stamp";
import { outdatedReviewHead } from "../repository/object-id";
import { excludedFileCategory } from "../review/reports/risk";
import { overviewCountSlot, type SavedOverviewCount } from "./overview-count";
import { profileKey } from "./profile";
import { ReviewSlots, retain } from "./retention";
import type { CacheScope } from "./sqlite-store";

export interface SavedPull {
  stamp?: string;
  reviewedHead?: string;
  commitCount?: { count: number; truncated: boolean };
  report: PullReport;
}

// Drop retired step data on read, without invalidating the saved assessment.
export function readSavedPull(saved: SavedPull | undefined) {
  if (!saved || !("walkthrough" in saved.report)) return saved;
  const { walkthrough: _, ...report } = saved.report;
  return { ...saved, report };
}

type CurrentCommit = CommitAuditEntry & {
  revision?: string;
  stamp?: string;
  profile: string;
};

export function displayedCommit(
  head: CurrentCommit | undefined,
  profile: string,
  displayPrevious: boolean,
) {
  if (!head || (head.profile !== profile && !displayPrevious)) return;
  return {
    id: head.id,
    report:
      head.profile === profile
        ? head.report
        : { ...head.report, previous: true as const },
  };
}

export class ReviewHistory {
  private readonly display: ReviewSlots<{
    url: string;
    pull?: SavedPull;
    overviewCount?: SavedOverviewCount;
    files: Map<string, CachedFileReport>;
    currentCommit?: CurrentCommit;
    audit: Map<string, CommitAuditEntry>;
  }>;
  constructor(
    private readonly sourceStore: CacheScope | undefined,
    running: (key: string) => boolean,
  ) {
    this.display = new ReviewSlots(running);
  }
  finished() {
    this.display.trim();
  }
  clear() {
    this.display.clear();
  }
  forget(url: string) {
    for (const [key, item] of this.display)
      if (item.url === url) this.display.delete(key);
  }
  resetPull(url: string, number: number) {
    const key = JSON.stringify([url, number]);
    const previous = this.display.get(key);
    this.display.delete(key);
    if (previous) {
      const next = this.memoryDisplay(url, number);
      next.audit = previous.audit;
      next.overviewCount = previous.overviewCount;
    }
  }
  memoryDisplay(url: string, number: number) {
    const key = JSON.stringify([url, number]);
    let item = this.display.get(key);
    if (!item) {
      item = { url, files: new Map(), audit: new Map() };
      this.display.touch(key, item);
    }
    return item;
  }

  lastPull(url: string, number: number) {
    return readSavedPull(
      this.sourceStore?.latest<SavedPull>(url, [
        "review-pull",
        `[${number},`,
      ])[0] ?? this.display.get(JSON.stringify([url, number]))?.pull,
    );
  }

  overviewCount(url: string, number: number, details: PullDetails) {
    const store = this.sourceStore;
    return overviewCountSlot(
      details,
      () =>
        store
          ? store.get<SavedOverviewCount>(url, "overview-count", String(number))
          : this.display.get(JSON.stringify([url, number]))?.overviewCount,
      (value) => {
        if (store) store.set(url, "overview-count", String(number), value);
        else this.memoryDisplay(url, number).overviewCount = value;
      },
    );
  }

  // A provider can omit revision information. Keep successes for display,
  // never in a profile's reusable evidence, and detach writers on revocation.
  unversionedWriter(url: string, number: number, reviewedHead?: string) {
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

  previousRating(url: string, number: number) {
    const last = this.lastPull(url, number);
    if (last)
      return {
        ...last.report,
        reviewedHead: last.reviewedHead,
        previous: true as const,
      };
    const memory = this.display.get(JSON.stringify([url, number]));
    if (
      memory?.files.size ||
      this.sourceStore?.latest(url, [`["review-history",${number},`]).length
    )
      return "partial" as const;
  }
  currentCommit(url: string, number: number) {
    return (
      this.sourceStore?.get<CurrentCommit>(
        url,
        "review-current-commit",
        String(number),
      ) ?? this.display.get(JSON.stringify([url, number]))?.currentCommit
    );
  }
  matchingHeadCommit(
    url: string,
    number: number,
    details: Pick<PullDetails, "headCommit" | "revision" | "queueStamp">,
  ) {
    const saved = this.currentCommit(url, number);
    if (
      details.revision &&
      saved?.revision === details.revision &&
      saved.id === details.headCommit &&
      sameComparison(
        stampAtRevision(url, details.revision, saved.stamp),
        stampAtRevision(url, details.revision, details.queueStamp),
      )
    )
      return saved;
  }

  clearCurrentCommit(url: string, number: number, id?: string) {
    if (id && this.currentCommit(url, number)?.id !== id) return;
    this.sourceStore?.delete(url, "review-current-commit", String(number));
    const memory = this.display.get(JSON.stringify([url, number]));
    if (memory) delete memory.currentCommit;
  }

  // Display fallbacks are deliberately separate from beginPull / reuseFile.
  // Their paths and SHAs must still be present in the live provider listing.
  addHistory(
    result: ReviewedPullDetails,
    url: string,
    number: number,
    details: PullDetails,
  ): ReviewedPullDetails {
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
    const outdatedHead = outdatedReviewHead(
      last?.reviewedHead,
      details.headCommit,
    );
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
    head?: {
      revision?: string;
      stamp?: string;
      model?: string;
      length?: ReviewLength;
      guidance?: ReviewGuidance;
    },
  ) {
    const item = { id, report, reviewedAt: report.reviewedAt ?? Date.now() };
    const key = randomUUID();
    const current = head && {
      ...item,
      revision: head.revision,
      stamp: head.stamp,
      profile: profileKey(head.model, head.length, head.guidance),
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
        if (current)
          store.set(url, "review-current-commit", String(number), current);
      });
    else {
      const memory = this.memoryDisplay(url, number);
      retain(memory.audit, key, item, 256);
      if (current) memory.currentCommit = current;
    }
    return item.reviewedAt;
  }
}
