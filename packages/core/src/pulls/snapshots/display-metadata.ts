import { PullDetailError } from "../../repository/errors";

type Row = Record<string, unknown>;

function scalars(row: Row, ...keys: string[]): Row {
  const result: Row = {};
  for (const key of keys) {
    const value = row[key];
    if (value === undefined) continue;
    if (value !== null && typeof value === "object")
      throw new PullDetailError("pull");
    result[key] = value;
  }
  return result;
}

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nested(value: unknown, ...keys: string[]): Row | undefined {
  if (value == null) return;
  if (!isRow(value)) throw new PullDetailError("pull");
  return scalars(value, ...keys);
}

// Persist only fields used to display the PR, bind its listings, and refresh
// feedback. Provider links, patches, user profiles and repository objects stay out.
export function displayMetadata(
  row: Row,
  github: boolean,
  gitlab?: boolean,
): Row {
  if (github) {
    return {
      ...scalars(
        row,
        "number",
        "title",
        "body",
        "updated_at",
        "draft",
        "commits",
        "changed_files",
        "comments",
        "review_comments",
        "mergeable",
        "mergeable_state",
      ),
      head: nested(row.head, "sha"),
      base: isRow(row.base)
        ? {
            ...scalars(row.base, "sha", "ref"),
            repo: nested(row.base.repo, "id"),
          }
        : nested(row.base),
      user: nested(row.user, "id"),
    };
  }
  if (gitlab)
    return {
      ...scalars(
        row,
        "iid",
        "title",
        "description",
        "draft",
        "sha",
        "target_branch",
        "state",
        "changes_count",
        "user_notes_count",
        "has_conflicts",
        "detailed_merge_status",
        "merge_status",
      ),
      diff_refs: nested(row.diff_refs, "base_sha", "head_sha"),
      author: nested(row.author, "id"),
    };
  return {
    ...scalars(
      row,
      "pullRequestId",
      "title",
      "description",
      "isDraft",
      "status",
      "targetRefName",
      "supportsIterations",
      "mergeStatus",
    ),
    repository: nested(row.repository, "id"),
    createdBy: nested(row.createdBy, "id"),
    lastMergeSourceCommit: nested(row.lastMergeSourceCommit, "commitId"),
    lastMergeTargetCommit: nested(row.lastMergeTargetCommit, "commitId"),
  };
}
