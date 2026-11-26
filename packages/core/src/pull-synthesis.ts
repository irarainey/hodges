import { createHash } from "node:crypto";
import type { PullReport } from "./contracts";
import type { FileSummary, PullDetails } from "./pull-details";
import { reviewMetadata } from "./pull-report";
import { recordReviewMetric } from "./review-metrics";

type Assessment = Pick<PullReport, "summary" | "scores" | "rationale">;

function assessment({ summary, scores, rationale }: Assessment): Assessment {
  return { summary, scores, rationale };
}

export type ChangeEvidence = FileSummary &
  (
    | { patch: string; partial: boolean; review: Assessment }
    | { unavailable: string }
  );
type Finding = ChangeEvidence | { groupReview: Assessment };
export interface PullEvidence {
  title: string;
  description: string;
  commits: string[];
  partial: boolean;
  scope: "group" | "whole PR";
  changes: Finding[];
  coverage: NonNullable<PullReport["coverage"]>;
}

export interface GroupReportCache {
  get(key: string): PullReport | undefined;
  set(key: string, report: PullReport): void;
}

// Reduce large reviews in bounded groups rather than discarding the tail of the PR.
function batches(findings: Finding[]) {
  const groups: Finding[][] = [[]];
  let length = 0;
  for (const finding of findings) {
    const chars = JSON.stringify(finding).length;
    if (length && length + chars > 48_000) {
      groups.push([]);
      length = 0;
    }
    groups[groups.length - 1].push(finding);
    length += chars;
  }
  return groups;
}

export async function synthesisePull(
  details: PullDetails,
  changes: ChangeEvidence[],
  assess: (evidence: PullEvidence) => Promise<PullReport>,
  signal: AbortSignal,
  cache?: GroupReportCache,
  onGroupHit?: () => void,
): Promise<PullReport> {
  const metadata = reviewMetadata(details);
  const coverage = {
    listed: changes.length,
    reviewed: changes.filter((change) => "review" in change).length,
    partialDiffs: changes.filter(
      (change) => "partial" in change && change.partial,
    ).length,
    listTruncated: details.files.truncated,
    ...(metadata.partial && { metadataPartial: true }),
  };
  const common = {
    title: metadata.title,
    description: metadata.description,
    commits: metadata.commits,
    coverage,
    partial:
      metadata.partial ||
      coverage.listTruncated ||
      coverage.reviewed < coverage.listed ||
      coverage.partialDiffs > 0,
  };
  let groups = batches(
    changes.map((change) =>
      "review" in change
        ? { ...change, review: assessment(change.review) }
        : change,
    ),
  );
  while (groups.length > 1) {
    const findings: Finding[] = [];
    for (const group of groups) {
      signal.throwIfAborted();
      const evidence: PullEvidence = {
        ...common,
        scope: "group",
        changes: group,
      };
      const key =
        cache &&
        createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
      const hit = key && cache?.get(key);
      if (hit) {
        recordReviewMetric("groupCacheHits");
        onGroupHit?.();
        findings.push({ groupReview: assessment(hit) });
      } else {
        const report = await assess(evidence);
        signal.throwIfAborted();
        if (key) cache?.set(key, report);
        findings.push({ groupReview: assessment(report) });
      }
    }
    groups = batches(findings);
  }
  signal.throwIfAborted();
  const report = await assess({
    ...common,
    scope: "whole PR",
    changes: groups[0],
  });
  return { ...report, coverage };
}
