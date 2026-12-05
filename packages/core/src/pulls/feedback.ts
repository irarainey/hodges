import {
  recordAzureApproval,
  recordHandledException,
} from "../observability/host-diagnostics";
import type { Reader as RepositoryReader } from "../repository/conditional-read";
import { RepositoryError } from "../repository/errors";
import { hasNextPage } from "./pagination";

type Reader = Pick<RepositoryReader, "github" | "gitlab" | "get">;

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

export function pullCountedComments(
  row: unknown,
  provider: { github: boolean; gitlab?: boolean },
) {
  if (provider.github) return githubCountedComments(row);
  if (!provider.gitlab || !record(row)) return;
  const total = row.user_notes_count;
  if (typeof total === "number" && Number.isSafeInteger(total) && total >= 0)
    return { hasComments: total > 0, total };
}

async function optional<T>(read: () => Promise<T>, signal?: AbortSignal) {
  try {
    signal?.throwIfAborted();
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

const azureId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function pullAuthorId(row: unknown, github: boolean, gitlab = false) {
  const author =
    record(row) && row[github ? "user" : gitlab ? "author" : "createdBy"];
  if (!record(author)) return;
  const id = author.id;
  if (github || gitlab) return numericId(id);
  return typeof id === "string" && azureId.test(id)
    ? id.toLowerCase()
    : undefined;
}

function numericId(id: unknown) {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0
    ? String(id)
    : undefined;
}

function authoredByMe(author?: string, viewer?: string) {
  return author && viewer ? author === viewer : undefined;
}

// An incomplete list can prove a known reviewer's vote, but not a total
// or the absence of a vote. Never retain reviewer objects or team roll-ups.
function azureApprovers(reviewers: unknown, complete: boolean) {
  if (!Array.isArray(reviewers)) return;
  const votes = new Map<string, boolean>();
  let approvedTeam = false;
  for (const reviewer of reviewers) {
    if (record(reviewer) && reviewer.isContainer === true) {
      if (reviewer.vote === 10 || reviewer.vote === 5) approvedTeam = true;
      continue;
    }
    if (
      !record(reviewer) ||
      typeof reviewer.id !== "string" ||
      !reviewer.id ||
      (reviewer.isContainer !== undefined && reviewer.isContainer !== false) ||
      typeof reviewer.vote !== "number" ||
      ![10, 5, 0, -5, -10].includes(reviewer.vote)
    ) {
      complete = false;
      continue;
    }
    votes.set(
      reviewer.id.toLowerCase(),
      reviewer.vote === 10 || reviewer.vote === 5,
    );
  }
  const approvals = [...votes.values()].filter(Boolean).length;
  // A positive team roll-up with no individual approval cannot prove who voted
  // or that the total is zero, even without a continuation header.
  return {
    votes,
    approvals,
    approvedTeam,
    complete: complete && !(approvedTeam && !approvals),
  };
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
      if (reader.github || reader.gitlab) {
        const { data } = await reader.get(
          new URL(reader.gitlab ? "/api/v4/user" : "/user", root),
        );
        if (record(data)) return numericId(data.id);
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
    author?: string,
  ) => {
    if (reader.gitlab) {
      const [id, approvals] = await Promise.all([
        viewer(),
        optional(async () => {
          const { data, headers } = await reader.get(
            new URL(`${root.href}/${number}/approvals`),
          );
          if (
            !record(data) ||
            (data.iid !== undefined && data.iid !== number) ||
            !Array.isArray(data.approved_by)
          )
            return;
          const voters = new Set<string>();
          let complete = !hasNextPage(headers, true);
          for (const approval of data.approved_by) {
            const voter =
              record(approval) &&
              record(approval.user) &&
              numericId(approval.user.id);
            if (voter) voters.add(voter);
            else complete = false;
          }
          return { voters, complete };
        }, signal),
      ]);
      signal?.throwIfAborted();
      return {
        authoredByMe: authoredByMe(author, id),
        approvedByMe:
          id && approvals
            ? approvals.voters.has(id) ||
              (approvals.complete ? false : undefined)
            : undefined,
        approvalCount: approvals?.complete ? approvals.voters.size : undefined,
        ...(!approvals?.complete &&
          approvals?.voters.size && {
            minimumApprovals: approvals.voters.size,
          }),
        commentCount: countedComments?.total,
        hasComments: countedComments?.hasComments ?? null,
      };
    }
    if (reader.github) {
      const id = await viewer();
      const reviews = await githubReviews(reader, root, number, signal, id);
      const total = countedComments?.total;
      const commentCount =
        total !== undefined && reviews?.bodyCount !== undefined
          ? total + reviews.bodyCount
          : undefined;
      return {
        authoredByMe: authoredByMe(author, id),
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
      azureApproval(reader, root, number, viewer, signal, author),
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
      if (!headers.get("link")?.includes('rel="next"'))
        return {
          approved: viewer ? approvers.has(viewer) : undefined,
          approvalCount: countKnown ? approvers.size : undefined,
          bodyCount,
          hasBody: bodyCount > 0,
        };
    }
    return { hasBody: bodyCount > 0 || undefined };
  }, signal);
}

// Votes can change without changes to the PR itself. Read the reviewer
// resource even when the list or the file snapshot was revalidated.
async function azureApproval(
  reader: Reader,
  root: URL,
  number: number,
  viewer: () => Promise<string | undefined>,
  signal?: AbortSignal,
  author?: string,
) {
  const endpoint = `${root.href}/${number}/reviewers`;
  const page = await optional(
    () => reader.get(new URL(`${endpoint}?api-version=7.1`)),
    signal,
  );
  if (!page) {
    recordAzureApproval("unavailable", "unknown");
    return {
      authoredByMe: author ? authoredByMe(author, await viewer()) : undefined,
    };
  }
  const { data, headers } = page;
  const rows = record(data) ? data.value : data;
  const list = azureApprovers(
    rows,
    !headers.get("x-ms-continuationtoken") &&
      (!record(data) ||
        data.count === undefined ||
        (Array.isArray(rows) && data.count === rows.length)),
  );
  // X-VSS-UserData is "GUID:name". Never retain the header or match on the name.
  const headerId = headers.get("x-vss-userdata")?.split(":", 1)[0];
  const id =
    headerId && azureId.test(headerId)
      ? headerId.toLowerCase()
      : await viewer();
  let vote = id ? list?.votes.get(id) : undefined;
  let individualApprovals = list?.approvals ?? 0;
  if (!list?.complete && vote === undefined && id && azureId.test(id)) {
    // Azure supports a single reviewer lookup even when the list cannot
    // establish the viewer's vote. It cannot establish the overall count.
    const own = await optional(
      () => reader.get(new URL(`${endpoint}/${id}?api-version=7.1`)),
      signal,
    );
    if (own) {
      vote = azureApprovers([own.data], true)?.votes.get(id);
      if (vote) individualApprovals++;
    }
  }
  recordAzureApproval(
    list ? (list.complete ? "complete" : "partial") : "unavailable",
    !id
      ? "identity-unknown"
      : vote === true
        ? "approved"
        : vote === false
          ? "not-approved"
          : list?.complete
            ? "not-listed"
            : "unknown",
  );
  const minimum = Math.max(
    Number(list?.approvedTeam === true),
    individualApprovals,
  );
  return {
    authoredByMe: authoredByMe(author, id),
    approvedByMe: vote ?? (id && list?.complete ? false : undefined),
    approvalCount: list?.complete ? list.approvals : undefined,
    ...(!list?.complete && minimum > 0 && { minimumApprovals: minimum }),
  };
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
