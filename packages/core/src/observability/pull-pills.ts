import type { PullSummary } from "../pulls/list/item";

type Pills = Pick<
  PullSummary,
  | "changedFiles"
  | "hasConflicts"
  | "approvedByMe"
  | "approvalCount"
  | "minimumApprovals"
  | "commentCount"
> & { draft?: boolean; filesWithCommit?: number };

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function flag(value: unknown) {
  return value === true ? "yes" : value === false ? "no" : "unknown";
}

export function pullPillDetails(pull: Pills) {
  const files = count(pull.changedFiles?.count);
  const minimum = count(pull.minimumApprovals);
  return {
    changedFiles:
      files === undefined
        ? "unknown"
        : pull.changedFiles?.truncated === true
          ? `${files}+`
          : files,
    draft: flag(pull.draft),
    approvals:
      count(pull.approvalCount) ?? (minimum ? `${minimum}+` : "unknown"),
    comments: count(pull.commentCount) ?? "unknown",
    approvedByMe: flag(pull.approvedByMe),
    conflict: flag(pull.hasConflicts),
    ...(count(pull.filesWithCommit) !== undefined && {
      filesWithCommit: pull.filesWithCommit,
    }),
  };
}

export function pagePillCounts(items: readonly PullSummary[]) {
  return {
    listedPRs: items.length,
    knownFileCounts: items.filter(
      (pr) => count(pr.changedFiles?.count) !== undefined,
    ).length,
    truncatedFileCounts: items.filter(
      (pr) => pr.changedFiles?.truncated === true,
    ).length,
    draftPills: items.filter((pr) => pr.draft === true).length,
    knownApprovalCounts: items.filter(
      (pr) => count(pr.approvalCount) !== undefined,
    ).length,
    prsWithApprovals: items.filter(
      (pr) =>
        (pr.approvalCount ?? pr.minimumApprovals ?? 0) > 0 ||
        pr.approvedByMe === true,
    ).length,
    commentPills: items.filter((pr) => pr.hasComments === true).length,
    unknownPersonalApprovals: items.filter(
      (pr) => pr.approvedByMe === undefined,
    ).length,
    conflictPills: items.filter((pr) => pr.hasConflicts === true).length,
  };
}
