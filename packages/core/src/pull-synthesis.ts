import type { PullReport } from "./contracts";
import type { FileSummary, PullDetails } from "./pull-details";
import { reviewMetadata } from "./pull-report";

export type ChangeEvidence = FileSummary &
  (
    | { patch: string; partial: boolean; review: PullReport }
    | { unavailable: string }
  );
type Finding = ChangeEvidence | { groupReview: PullReport };
export interface PullEvidence {
  title: string;
  description: string;
  commits: string[];
  partial: boolean;
  scope: "group" | "whole PR";
  changes: Finding[];
  coverage: NonNullable<PullReport["coverage"]>;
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
  let groups = batches(changes);
  while (groups.length > 1) {
    const findings: Finding[] = [];
    for (const group of groups) {
      signal.throwIfAborted();
      findings.push({
        groupReview: await assess({
          ...common,
          scope: "group",
          changes: group,
        }),
      });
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
