import {
  descriptionCheckStatus,
  isDescriptionVerdict,
  type PullReport,
} from "../../contracts/reports";
import { RepositoryError } from "../../repository/errors";
import {
  isComparisonRevision,
  isGitObjectId,
  outdatedReviewHead,
} from "../../repository/object-id";
import { queueRiskQualifier } from "../../review/reports/risk";

export interface PullFeedback {
  authoredByMe?: boolean;
  approvedByMe?: boolean;
  approvalCount?: number;
  minimumApprovals?: number;
  hasComments?: boolean | null;
  commentCount?: number;
}

export type QueueDescriptionStatus =
  | ReturnType<typeof descriptionCheckStatus>
  | "Out of date";

export function isQueueDescriptionStatus(
  value: unknown,
): value is QueueDescriptionStatus {
  return (
    isDescriptionVerdict(value) ||
    value === "Out of date" ||
    value === "Timed out" ||
    value === "Unavailable" ||
    value === "Not checked"
  );
}

export interface PullVersions {
  version?: string;
  descriptionVersion?: string;
}

export interface PullTabBadges {
  changedFiles?: { count: number; truncated: boolean };
  commitCount?: { count: number; truncated: boolean };
  reviewLevel?: PullReport["level"];
  commitReviewLevel?: PullReport["level"];
  fileReviewLevel?: PullReport["level"];
  descriptionStatus?: QueueDescriptionStatus;
}

export interface PullSummary extends PullFeedback, PullVersions, PullTabBadges {
  number: number;
  title: string;
  openedAt?: number;
  updatedAt?: number;
  headCommittedAt?: number;
  author: string;
  source: string;
  fromFork?: true;
  target: string;
  draft?: true;
  hasConflicts?: boolean;
  comparison?:
    | { ahead: number; behind: number; unavailable?: never }
    | { ahead?: number; behind?: number; unavailable: string };
  headCommit?: string;
  reviewQualifier?: string;
  outdatedHead?: string;
  partiallyReviewed?: true;
}

export const pullPageSize = 30;

export interface PullPage {
  items: PullSummary[];
  more: boolean;
  /** Rows were listed, but the provider paused enrichment. Don't fetch the next page yet. */
  retryAfterMs?: number;
}

export function validatePage(input: unknown) {
  if (
    typeof input !== "number" ||
    !Number.isSafeInteger(input) ||
    input < 1 ||
    input > 10000
  )
    throw new RepositoryError("Invalid pull request page.");
  return input;
}

function field(obj: unknown, key: string): unknown {
  return obj && typeof obj === "object" ? Reflect.get(obj, key) : undefined;
}

function fromFork(row: object, github: boolean, gitlab: boolean) {
  if (!github && !gitlab) return !!field(row, "forkSource");
  const source = github
    ? field(field(field(row, "head"), "repo"), "id")
    : field(row, "source_project_id");
  const target = github
    ? field(field(field(row, "base"), "repo"), "id")
    : field(row, "target_project_id");
  return (
    typeof source === "number" &&
    typeof target === "number" &&
    source !== target
  );
}

const azureListDescriptionLimit = 400;

// Use metadata available on both list and detail responses. Azure truncates
// descriptions in the list; opening the PR still checks the full review evidence.
export function queueStamp(
  row: unknown,
  github: boolean,
  revision?: string,
): string | undefined {
  // Keep the five-field cache stamp. diff_refs is detail-only, so only
  // fileSource can certify the GitLab merge base, not the queue.
  if (!github && typeof field(row, "iid") === "number") {
    const head = field(row, "sha");
    if (!isGitObjectId(head)) return;
    const body = field(row, "description");
    return JSON.stringify([
      head,
      null,
      field(row, "target_branch"),
      field(row, "title"),
      typeof body === "string" ? body : "",
    ]);
  }
  const commit = (key: string) =>
    field(field(row, key), github ? "sha" : "commitId");
  let head = commit(github ? "head" : "lastMergeSourceCommit");
  let base = commit(github ? "base" : "lastMergeTargetCommit");
  // An Azure detail read can confirm the iteration before lastMerge* exists.
  // Never synthesize a revision for a list row or infer a missing target branch.
  if (
    !github &&
    head == null &&
    isComparisonRevision(revision) &&
    typeof field(row, "targetRefName") === "string"
  ) {
    const [source, common]: [string, string] = JSON.parse(revision);
    head = source;
    base ??= common;
  }
  if (typeof head !== "string" || !head) return;
  const body = field(row, github ? "body" : "description");
  return JSON.stringify([
    head,
    base,
    github ? field(field(row, "base"), "ref") : field(row, "targetRefName"),
    field(row, "title"),
    typeof body === "string"
      ? github
        ? body
        : body.slice(0, azureListDescriptionLimit)
      : "",
  ]);
}

// The stamp contains PR text. Only return an opaque comparison key to the queue.
export async function queueVersion(stamp: string | undefined) {
  if (stamp === undefined) return;
  return btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stamp)),
      ),
    ),
  );
}

// Only a detail read can certify an Azure description at or beyond the list limit.
export function azureDescriptionVersion(description: unknown) {
  if (
    typeof description === "string" &&
    description.length >= azureListDescriptionLimit
  )
    return queueVersion(description);
}

export type QueueRating = (
  number: number,
  stamp?: string,
) =>
  | (PullReport & {
      reviewedHead?: string;
      fileReviewLevel?: PullReport["level"];
    })
  | "partial"
  | undefined;

export function queueReview(
  report: ReturnType<QueueRating>,
  head?: string,
): Pick<
  PullSummary,
  | "reviewLevel"
  | "reviewQualifier"
  | "descriptionStatus"
  | "partiallyReviewed"
  | "outdatedHead"
> {
  if (report === "partial") return { partiallyReviewed: true as const };
  if (!report) return {};
  const outdatedHead = outdatedReviewHead(report.reviewedHead, head);
  return {
    reviewLevel: report.level,
    ...(outdatedHead && { outdatedHead }),
    descriptionStatus: outdatedHead
      ? "Out of date"
      : descriptionCheckStatus(
          report.previous ? undefined : report.descriptionCheck,
        ),
    reviewQualifier: outdatedHead
      ? "Previous review"
      : queueRiskQualifier(report),
  };
}

export function mergeConflicts(
  row: unknown,
  github: boolean,
  gitlab = false,
): boolean | undefined {
  if (gitlab) {
    const status = field(row, "detailed_merge_status");
    if (status === "conflict" || field(row, "has_conflicts") === true)
      return true;
    // GitLab also reports has_conflicts=false while its merge check is pending.
    if (
      status === "mergeable" ||
      field(row, "merge_status") === "can_be_merged" ||
      (field(row, "merge_status") === "cannot_be_merged" &&
        field(row, "has_conflicts") === false)
    )
      return false;
    return;
  }
  if (github) {
    const mergeable = field(row, "mergeable");
    if (typeof mergeable === "boolean") return !mergeable;
    if (field(row, "mergeable_state") === "dirty") return true;
  } else {
    const status = field(row, "mergeStatus");
    if (status === "conflicts") return true;
    if (status === "succeeded") return false;
  }
}

export async function queueItem(
  row: unknown,
  github: boolean,
  rating?: QueueRating,
  gitlab = false,
): Promise<PullSummary> {
  const malformed = () =>
    new RepositoryError(
      "The provider returned an unexpected pull request response.",
    );
  if (!row || typeof row !== "object") throw malformed();
  const number = field(
    row,
    github ? "number" : gitlab ? "iid" : "pullRequestId",
  );
  const title = field(row, "title");
  function timestamp(key: string) {
    const raw = field(row, key);
    if (raw == null) return;
    const time = typeof raw === "string" ? Date.parse(raw) : NaN;
    if (!Number.isFinite(time)) {
      if (gitlab) return;
      throw malformed();
    }
    return time;
  }
  const openedAt = timestamp(github || gitlab ? "created_at" : "creationDate");
  const updatedAt = github || gitlab ? timestamp("updated_at") : undefined;
  const author = github
    ? field(field(row, "user"), "login")
    : gitlab
      ? field(field(row, "author"), "username")
      : field(field(row, "createdBy"), "displayName");
  const source = github
    ? field(field(row, "head"), "ref")
    : field(row, gitlab ? "source_branch" : "sourceRefName");
  const target = github
    ? field(field(row, "base"), "ref")
    : field(row, gitlab ? "target_branch" : "targetRefName");
  if (
    typeof number !== "number" ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    typeof title !== "string" ||
    typeof source !== "string" ||
    typeof target !== "string"
  )
    throw malformed();
  const head = gitlab
    ? field(row, "sha")
    : field(
        field(row, github ? "head" : "lastMergeSourceCommit"),
        github ? "sha" : "commitId",
      );
  const stamp = queueStamp(row, github);
  const report = rating?.(number, stamp);
  const hasConflicts = mergeConflicts(row, github, gitlab);
  return {
    number,
    title,
    ...(openedAt !== undefined && { openedAt }),
    ...(updatedAt !== undefined && { updatedAt }),
    author: typeof author === "string" ? author : "Unknown author",
    ...(fromFork(row, github, gitlab) && { fromFork: true }),
    source: github || gitlab ? source : source.replace(/^refs\/heads\//, ""),
    target: gitlab ? target : target.replace(/^refs\/heads\//, ""),
    ...(field(row, github || gitlab ? "draft" : "isDraft") === true && {
      draft: true,
    }),
    ...(hasConflicts !== undefined && { hasConflicts }),
    ...(typeof head === "string" &&
      head &&
      (!gitlab || isGitObjectId(head)) && { headCommit: head }),
    ...(stamp && { version: await queueVersion(stamp) }),
    ...queueReview(
      report,
      (github || gitlab) && typeof head === "string" ? head : undefined,
    ),
  };
}
