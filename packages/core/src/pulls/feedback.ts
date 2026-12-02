import { recordHandledException } from "../observability/host-diagnostics";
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
    recordHandledException("feedback", error);
    return undefined;
  }
}

// An incomplete reviewer list can prove a personal approval, but not a total
// or the absence of a vote. Never retain reviewer objects or team roll-ups.
function azureApprovers(reviewers: unknown, complete: boolean) {
  if (!Array.isArray(reviewers)) return;
  const ids = new Set<string>();
  for (const reviewer of reviewers) {
    if (record(reviewer) && reviewer.isContainer === true) continue;
    if (
      !record(reviewer) ||
      typeof reviewer.id !== "string" ||
      !reviewer.id ||
      (reviewer.isContainer !== undefined && reviewer.isContainer !== false) ||
      typeof reviewer.vote !== "number"
    ) {
      complete = false;
      continue;
    }
    if (reviewer.vote === 10 || reviewer.vote === 5)
      ids.add(reviewer.id.toLowerCase());
  }
  return { ids, complete };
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
    const [approval, comments] = await Promise.all([
      azureApproval(reader, root, number, viewer, signal),
      azureComments(reader, root, number, signal),
    ]);
    return {
      ...approval,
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

// Votes can change without changes to the PR itself. Read the reviewer
// resource even when the list or the file snapshot was revalidated.
function azureApproval(
  reader: Reader,
  root: URL,
  number: number,
  viewer: () => Promise<string | undefined>,
  signal?: AbortSignal,
) {
  return optional(async () => {
    const { data, headers } = await reader.get(
      new URL(`${root.href}/${number}/reviewers?api-version=7.1`),
    );
    if (!record(data)) return;
    const votes = azureApprovers(
      data.value,
      !headers.has("x-ms-continuationtoken"),
    );
    if (!votes) return;
    // X-VSS-UserData is "GUID:name". Use only the ID from this PAT's
    // response; never return, cache or log the header.
    const id =
      /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):/i
        .exec(headers.get("x-vss-userdata") ?? "")?.[1]
        ?.toLowerCase() ?? (await viewer());
    return {
      approvedByMe:
        id && (votes.complete || votes.ids.has(id))
          ? votes.ids.has(id)
          : undefined,
      approvalCount: votes.complete ? votes.ids.size : undefined,
    };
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
