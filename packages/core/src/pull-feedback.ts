import { RepositoryError, type repositoryReader } from "./repositories";

type Reader = Pick<ReturnType<typeof repositoryReader>, "github" | "get">;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function githubCountedComments(row: unknown) {
  if (!record(row)) return;
  const counts = [row.comments, row.review_comments];
  if (
    counts.some(
      (n) => typeof n === "number" && Number.isSafeInteger(n) && n > 0,
    )
  )
    return true;
  if (counts.every((n) => n === 0)) return false;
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
  return ids;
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
    approvers?: Set<string>,
    countedComments?: boolean,
  ) => {
    if (reader.github) {
      const id = await viewer();
      const reviews =
        id || countedComments !== true
          ? await githubReviews(reader, root, number, signal, id)
          : undefined;
      return {
        approvedByMe: reviews?.approved,
        approvalCount: reviews?.approvalCount,
        hasComments:
          countedComments || reviews?.hasBody
            ? true
            : countedComments === false
              ? (reviews?.hasBody ?? null)
              : null,
      };
    }
    const [id, hasComments] = await Promise.all([
      approvers && viewer(),
      azureHasComments(reader, root, number, signal),
    ]);
    return {
      approvedByMe: id ? approvers?.has(id) : undefined,
      approvalCount: approvers?.size,
      hasComments: hasComments ?? null,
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
    let hasBody = false;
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
          hasBody = true;
          if (!viewer) return { hasBody };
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
          hasBody,
        };
    }
    return { hasBody: hasBody || undefined };
  }, signal);
}

function azureHasComments(
  reader: Reader,
  root: URL,
  number: number,
  signal?: AbortSignal,
) {
  return optional(async () => {
    const { data } = await reader.get(
      new URL(`${root.href}/${number}/threads?api-version=7.1`),
    );
    if (!record(data) || !Array.isArray(data.value)) return;
    for (const thread of data.value) {
      if (!record(thread)) return;
      if (thread.isDeleted) continue;
      if (!Array.isArray(thread.comments)) return;
      for (const comment of thread.comments) {
        if (!record(comment) || typeof comment.commentType !== "string") return;
        if (!comment.isDeleted && comment.commentType === "text") return true;
      }
    }
    return false;
  }, signal);
}
