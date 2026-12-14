import type { FileReport } from "../contracts/reports";
import type { ReviewGuidance, ReviewLength } from "../contracts/review-options";
import type { OverviewNote } from "../review/overview/groups";
import { profileKey } from "./profile";
import { retain } from "./retention";

type Checkpoint = {
  url: string;
  reports: Map<number, FileReport>;
  summaries: Map<string, Pick<FileReport, "summary" | "model">>;
};

export class ReviewCheckpoints {
  private readonly unfinished = new Map<string, Checkpoint>();
  private readonly groups = new Map<
    string,
    { url: string; notes: Map<string, OverviewNote[]> }
  >();

  file(
    url: string,
    number: number,
    revision: string,
    path: string,
    fingerprint: string,
    context: FileReport["context"],
    contentsDiff: boolean,
    model?: string,
    length?: ReviewLength,
    guidance?: ReviewGuidance,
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
    const run: Checkpoint = this.unfinished.get(key) ?? {
      url,
      reports: new Map(),
      summaries: new Map(),
    };
    retain(this.unfinished, key, run, 16);
    return {
      reports: run.reports,
      summaries: run.summaries,
      finish: () => this.unfinished.delete(key),
    };
  }

  overview(
    url: string,
    subject: number | readonly [string, string],
    fresh = false,
  ) {
    const key = JSON.stringify([url, subject]);
    const saved = (!fresh && this.groups.get(key)) || {
      url,
      notes: new Map<string, OverviewNote[]>(),
    };
    retain(this.groups, key, saved, 24);
    return saved.notes;
  }

  forget(url: string) {
    for (const [key, run] of this.unfinished)
      if (run.url === url) this.unfinished.delete(key);
    for (const [key, saved] of this.groups)
      if (saved.url === url) this.groups.delete(key);
  }

  clear() {
    this.unfinished.clear();
    this.groups.clear();
  }
}
