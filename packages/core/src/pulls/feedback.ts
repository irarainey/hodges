import { RepositoryError } from "../repository/errors";
import type { repositoryReader } from "../repository/reader";

type Reader = Pick<ReturnType<typeof repositoryReader>, "github" | "get">;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function githubCountedComments(row: unknown) {
  if (!record(row)) return;
  const counts = [row.comments, row.review_comments];
  const known = counts.filter(
    (n): n is number =>
      typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
  );
  const sum = known.reduce((total, n) => total + n, 0);
  if (known.length === counts.length && Number.isSafeInteger(sum))
    return { hasComments: sum > 0, total: sum };
  if (sum > 0) return { hasComments: true };
}

async function optional<T>(read: () => Promise<T>, signal?: AbortSignal) {
  try {
    const result = await read();
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    if (!(error instanceof RepositoryError)) throw error;
    return undefined;
  }
}

// Keep only individual approval IDs from the Azure list, not the reviewer objects.
export function azureApprovers(row: unknown) {
  if (!record(row) || !Array.isArray(row.reviewers)) return;
  const ids = new Set<string>();
  for (const reviewer of row.reviewers) {
    if (
      !record(reviewer) ||
      typeof reviewer.id !== "string" ||
      typeof reviewer.vote !== "number"
    )
      return;
    if (!reviewer.isContainer && (reviewer.vote === 10 || reviewer.vote === 5))
      ids.add(reviewer.id.toLowerCase());
  }
  return [...ids];
}

// The repository token can belong to a different person from the model account.
export function pullFeedbackReader(
  reader: Reader,
  root: URL,
  signal?: AbortSignal,
) {
  let identity: Promise<string | undefined> | undefined;
  const viewer = () =>
    (identity ??= optional(async () => {
      if (reader.github) {
        const { data } = await reader.get(new URL("/user", root));
        if (
          record(data) &&
          typeof data.id === "number" &&
          Number.isSafeInteger(data.id) &&
          data.id > 0
        )
          return String(data.id);
      } else {
        const org = root.pathname.split("/")[1];
        const { data } = await reader.get(
          new URL(
            `/${org}/_apis/connectionData?api-version=7.1-preview.1`,
            root,
          ),
        );
        if (
          record(data) &&
          record(data.authenticatedUser) &&
          typeof data.authenticatedUser.id === "string"
        )
          return data.authenticatedUser.id.toLowerCase();
      }
    }, signal));
  return async (
    number: number,
    approvers?: string[],
    countedComments?: ReturnType<typeof githubCountedComments>,
  ) => {
    if (reader.github) {
      const id = await viewer();
      const reviews = await githubReviews(reader, root, number, signal, id);
      const total = countedComments?.total;
      const commentCount =
        total !== undefined && reviews?.bodyCount !== undefined
          ? total + reviews.bodyCount
          : undefined;
      return {
        approvedByMe: reviews?.approved,
        approvalCount: reviews?.approvalCount,
        commentCount: Number.isSafeInteger(commentCount)
          ? commentCount
          : undefined,
        hasComments:
          countedComments?.hasComments || reviews?.hasBody
            ? true
            : total === 0
              ? (reviews?.hasBody ?? null)
              : null,
      };
    }
    const [id, comments] = await Promise.all([
      approvers && viewer(),
      azureComments(reader, root, number, signal),
    ]);
    return {
      approvedByMe: id ? approvers?.includes(id) : undefined,
      approvalCount: approvers?.length,
      commentCount: comments?.count,
      hasComments: comments?.hasComments ?? null,
    };
  };
}

// GitHub returns reviews oldest first. A comment-only or pending review doesn't
// revoke an approval; a later change request or dismissal does.
function githubReviews(
  reader: Reader,
  root: URL,
  number: number,
  signal?: AbortSignal,
  viewer?: string,
) {
  return optional(async () => {
    const approvers = new Set<string>();
    let countKnown = true;
    let bodyCount = 0;
    for (let page = 1; page <= 30; page++) {
      signal?.throwIfAborted();
      const { data, headers } = await reader.get(
        new URL(`${root.href}/${number}/reviews?per_page=100&page=${page}`),
      );
      if (!Array.isArray(data)) return;
      for (const review of data) {
        if (!record(review) || typeof review.state !== "string") return;
        if (
          review.state !== "PENDING" &&
          typeof review.body === "string" &&
          review.body.trim()
        ) {
          bodyCount++;
        }
        if (viewer) {
          if (review.state === "COMMENTED" || review.state === "PENDING")
            continue;
          if (!record(review.user) || !Number.isSafeInteger(review.user.id)) {
            countKnown = false;
            continue;
          }
          const id = String(review.user.id);
          switch (review.state) {
            case "APPROVED":
              approvers.add(id);
              break;
            case "CHANGES_REQUESTED":
            case "DISMISSED":
              approvers.delete(id);
              break;
            default:
              if (id === viewer) return;
              countKnown = false;
          }
        }
      }
      if (!headers.get("link")?.includes('rel="next"'))
        return {
          approved: viewer ? approvers.has(viewer) : undefined,
          approvalCount: viewer && countKnown ? approvers.size : undefined,
          bodyCount,
          hasBody: bodyCount > 0,
        };
    }
    return { hasBody: bodyCount > 0 || undefined };
  }, signal);
}

function azureComments(
  reader: Reader,
  root: URL,
  number: number,
  signal?: AbortSignal,
) {
  return optional(async () => {
    const { data, headers } = await reader.get(
      new URL(`${root.href}/${number}/threads?api-version=7.1`),
    );
    if (!record(data) || !Array.isArray(data.value)) return;
    let count = 0;
    let complete = !headers.get("x-ms-continuationtoken");
    for (const thread of data.value) {
      if (!record(thread)) {
        complete = false;
        continue;
      }
      if (thread.isDeleted) continue;
      if (!Array.isArray(thread.comments)) {
        complete = false;
        continue;
      }
      for (const comment of thread.comments) {
        if (!record(comment) || typeof comment.commentType !== "string")
          complete = false;
        else if (!comment.isDeleted && comment.commentType === "text") count++;
      }
    }
    return {
      count: complete ? count : undefined,
      hasComments: count > 0 || (complete ? false : null),
    };
  }, signal);
}
