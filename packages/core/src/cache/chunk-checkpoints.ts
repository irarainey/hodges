import type { FileReport } from "../contracts/reports";
import type { ReviewGuidance, ReviewLength } from "../contracts/review-options";
import { profileKey } from "./profile";
import { retain } from "./retention";

type Checkpoint = {
  url: string;
  reports: Map<number, FileReport>;
  summaries: Map<string, Pick<FileReport, "summary" | "model">>;
};

export class ChunkCheckpoints {
  private readonly unfinished = new Map<string, Checkpoint>();

  open(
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

  forget(url: string) {
    for (const [key, run] of this.unfinished)
      if (run.url === url) this.unfinished.delete(key);
  }

  clear() {
    this.unfinished.clear();
  }
}
